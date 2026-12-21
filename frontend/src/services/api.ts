import type {
  KnowledgeBaseOverview,
  SearchResponse,
  SearchType,
  SearchResultItem,
  AnswerResponse,
  EntityResult,
  EntitySearchResponse,
  EdgeResult,
  DocumentResult,
  DocumentSummary,
  NeighborhoodResponse,
  PathFindingResult,
  ChatMessage,
  ChatResponse,
  ChatChunk,
} from '../types/api';

const API_BASE_URL = '/api/knowledge';
const ASSISTANT_BASE_URL = '/api/assistant';

function normalizeChatChunk(raw: unknown): ChatChunk | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  if (typeof obj._tag === 'string') {
    return obj as unknown as ChatChunk;
  }

  if (typeof obj.type === 'string') {
    return { ...obj, _tag: obj.type } as unknown as ChatChunk;
  }

  const keys = Object.keys(obj);
  if (keys.length === 1) {
    const tag = keys[0];
    if (
      tag &&
      ['text_delta', 'tool_start', 'tool_result', 'done', 'error'].includes(tag)
    ) {
      const payload = obj[tag];
      if (typeof payload === 'object' && payload !== null) {
        return { _tag: tag, ...(payload as Record<string, unknown>) } as ChatChunk;
      }
      return { _tag: tag, content: String(payload ?? '') } as ChatChunk;
    }
  }

  return null;
}

function parseJsonField<T>(val: unknown, fallback: T): T {
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return typeof parsed === 'object' && parsed !== null ? parsed : fallback;
    } catch {
      return fallback;
    }
  }
  return (val as T) ?? fallback;
}

function normalizeSearchItem(item: SearchResultItem): SearchResultItem {
  return {
    ...item,
    metadata: parseJsonField(item.metadata, {}),
  };
}

function normalizeEntity(entity: EntityResult): EntityResult {
  return {
    ...entity,
    properties: parseJsonField(entity.properties, {}),
    metadata: parseJsonField(entity.metadata, {}),
  };
}

function normalizeEdge(edge: EdgeResult): EdgeResult {
  return {
    ...edge,
    properties: parseJsonField(edge.properties, {}),
  };
}

function normalizeDocument(doc: DocumentResult): DocumentResult {
  return {
    ...doc,
    metadata: parseJsonField(doc.metadata, {}),
  };
}

async function handleResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    let errorMessage = `HTTP ${response.status}: ${response.statusText}`;
    try {
      const parsed = JSON.parse(errorText);
      if (parsed.message) errorMessage = parsed.message;
      else if (parsed.error) errorMessage = parsed.error;
    } catch {
      if (errorText) errorMessage = errorText;
    }
    throw new Error(errorMessage);
  }
  return response.json();
}

export const ApiService = {
  /**
   * Retrieves high-level knowledge base metrics (doc count, chunks, entities, relationships, last sync).
   */
  async getOverview(): Promise<KnowledgeBaseOverview> {
    const response = await fetch(`${API_BASE_URL}/overview`);
    return handleResponse<KnowledgeBaseOverview>(response);
  },

  /**
   * Performs hybrid, vector, or keyword search across document chunks.
   */
  async search(
    query: string,
    options: {
      limit?: number;
      searchType?: SearchType;
    } = {}
  ): Promise<SearchResponse> {
    const { limit = 10, searchType = 'hybrid' } = options;
    const response = await fetch(`${API_BASE_URL}/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, limit, searchType }),
    });
    const res = await handleResponse<SearchResponse>(response);
    return {
      ...res,
      results: (res.results || []).map(normalizeSearchItem),
    };
  },

  /**
   * Answers natural language questions using GraphRAG context retrieval, synthesis, and citations.
   */
  async ask(
    query: string,
    options: {
      topK?: number;
      maxHops?: number;
      generateAnswer?: boolean;
    } = {}
  ): Promise<AnswerResponse> {
    const { topK = 5, maxHops = 2, generateAnswer = true } = options;
    const response = await fetch(`${API_BASE_URL}/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, topK, maxHops, generateAnswer }),
    });
    const res = await handleResponse<AnswerResponse>(response);
    return {
      ...res,
      groundedEntities: (res.groundedEntities || []).map(normalizeEntity),
      groundedRelationships: (res.groundedRelationships || []).map(normalizeEdge),
    };
  },

  /**
   * Retrieves raw document content and metadata by ID.
   */
  async getDocument(id: string): Promise<DocumentResult | null> {
    const response = await fetch(`${API_BASE_URL}/documents/${encodeURIComponent(id)}`);
    if (response.status === 404) return null;
    const doc = await handleResponse<DocumentResult>(response);
    return doc ? normalizeDocument(doc) : null;
  },

  /**
   * Retrieves entity metadata and attributes by ID.
   */
  async getEntity(id: string): Promise<EntityResult | null> {
    const response = await fetch(`${API_BASE_URL}/entities/${encodeURIComponent(id)}`);
    if (response.status === 404) return null;
    const entity = await handleResponse<EntityResult>(response);
    return entity ? normalizeEntity(entity) : null;
  },

  /**
   * Retrieves summary list of all documents associated with an entity.
   */
  async getEntityDocuments(entityId: string): Promise<DocumentSummary[]> {
    try {
      const response = await fetch(
        `${API_BASE_URL}/entities/${encodeURIComponent(entityId)}/documents`
      );
      if (response.status === 404) return [];
      const docs = await handleResponse<DocumentSummary[]>(response);
      return docs || [];
    } catch {
      return [];
    }
  },

  /**
   * Searches entities by name or keyword for autocomplete and discovery.
   */
  async searchEntities(query = '', limit = 10): Promise<EntityResult[]> {
    const response = await fetch(`${API_BASE_URL}/entities/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, limit }),
    });
    const res = await handleResponse<EntitySearchResponse>(response);
    return (res.entities || []).map(normalizeEntity);
  },

  /**
   * Retrieves top connected entities (graph hubs) sorted by relationship degree.
   */
  async getTopEntities(limit = 8): Promise<EntityResult[]> {
    try {
      const response = await fetch(`${API_BASE_URL}/entities/top`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit }),
      });
      if (response.ok) {
        const res = await handleResponse<EntitySearchResponse>(response);
        return (res.entities || []).map(normalizeEntity);
      }
    } catch {
      // Fallback
    }
    return this.searchEntities('', limit);
  },

  /**
   * Traverses graph neighborhood around target entity up to maxDepth hops.
   */
  async getNeighborhood(
    entityId: string,
    options: {
      maxDepth?: number;
      relationTypes?: string[];
      minConfidence?: number;
    } = {}
  ): Promise<NeighborhoodResponse> {
    const { maxDepth = 2, relationTypes, minConfidence } = options;
    const response = await fetch(`${API_BASE_URL}/neighborhood`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entityId,
        maxDepth,
        relationTypes: relationTypes && relationTypes.length > 0 ? relationTypes : undefined,
        minConfidence,
      }),
    });
    const res = await handleResponse<NeighborhoodResponse>(response);
    return {
      ...res,
      entities: (res.entities || []).map(normalizeEntity),
      edges: (res.edges || []).map(normalizeEdge),
    };
  },

  /**
   * Discovers multi-hop relational paths between source and target entities.
   */
  async findPaths(
    sourceEntityId: string,
    targetEntityId: string,
    options: {
      maxDepth?: number;
      relationTypes?: string[];
      direction?: 'OUTBOUND' | 'INBOUND' | 'BOTH';
    } = {}
  ): Promise<PathFindingResult> {
    const { maxDepth = 4, relationTypes, direction = 'BOTH' } = options;
    const response = await fetch(`${API_BASE_URL}/paths`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceEntityId,
        targetEntityId,
        maxDepth,
        relationTypes: relationTypes && relationTypes.length > 0 ? relationTypes : undefined,
        direction,
      }),
    });
    const res = await handleResponse<PathFindingResult>(response);
    return {
      ...res,
      paths: (res.paths || []).map((p) => ({
        ...p,
        edges: (p.edges || []).map(normalizeEdge),
      })),
      entities: (res.entities || []).map(normalizeEntity),
    };
  },

  async getAssistantHistory(sessionId: string): Promise<ChatMessage[]> {
    const response = await fetch(
      `${ASSISTANT_BASE_URL}/${encodeURIComponent(sessionId)}/history`,
    );
    return handleResponse<ChatMessage[]>(response);
  },

  async clearAssistantHistory(sessionId: string): Promise<void> {
    const response = await fetch(
      `${ASSISTANT_BASE_URL}/${encodeURIComponent(sessionId)}/clear-history`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      },
    );
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }
  },

  async chatWithAssistant(
    sessionId: string,
    message: string,
  ): Promise<ChatResponse> {
    const response = await fetch(
      `${ASSISTANT_BASE_URL}/${encodeURIComponent(sessionId)}/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message }),
      },
    );
    return handleResponse<ChatResponse>(response);
  },

  async streamChatWithAssistant(
    sessionId: string,
    message: string,
    onChunk: (chunk: ChatChunk) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    if (signal?.aborted) return;

    const putResponse = await fetch(
      `${ASSISTANT_BASE_URL}/${encodeURIComponent(sessionId)}/chat-stream`,
      {
        method: 'PUT',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'Stream-TTL': '300',
        },
        body: JSON.stringify({ message }),
      },
    );

    if (!putResponse.ok) {
      throw new Error(
        `Failed to create stream session: ${putResponse.status} ${putResponse.statusText}`,
      );
    }

    const location = putResponse.headers.get('Location');
    if (!location) {
      throw new Error('Missing Location header from stream session creation');
    }

    let sessionPath = location;
    try {
      if (
        sessionPath.startsWith('http://') ||
        sessionPath.startsWith('https://')
      ) {
        sessionPath = new URL(sessionPath).pathname;
      }
    } catch {
      // keep raw path
    }

    const slotUrl = `${sessionPath}/streams/%24result?live=sse&offset=-1`;

    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        fetch(sessionPath, { method: 'DELETE' }).catch(() => {});
        resolve();
        return;
      }

      const eventSource = new EventSource(slotUrl);
      let isClosed = false;

      const cleanup = () => {
        if (isClosed) return;
        isClosed = true;
        eventSource.close();
        fetch(sessionPath, { method: 'DELETE' }).catch(() => {});
      };

      signal?.addEventListener('abort', () => {
        cleanup();
        resolve();
      });

      const handleData = (event: MessageEvent) => {
        try {
          const data = JSON.parse(event.data);
          const processItem = (item: unknown) => {
            const chunk = normalizeChatChunk(item);
            if (chunk) {
              onChunk(chunk);
              if (chunk._tag === 'done') {
                cleanup();
                resolve();
                return true;
              }
            }
            return false;
          };

          if (Array.isArray(data)) {
            for (const item of data) {
              if (processItem(item)) return;
            }
          } else if (data && typeof data === 'object') {
            processItem(data);
          }
        } catch (err) {
          console.warn('Failed to parse SSE update:', err);
        }
      };

      eventSource.addEventListener('data', handleData as EventListener);
      eventSource.addEventListener('message', handleData as EventListener);
      eventSource.onmessage = handleData;

      eventSource.addEventListener('control', (event: Event) => {
        try {
          const msgEvent = event as MessageEvent;
          const control = JSON.parse(msgEvent.data);
          if (control?.streamClosed) {
            cleanup();
            resolve();
          }
        } catch {
          // ignore
        }
      });

      eventSource.onerror = (err) => {
        if (eventSource.readyState === EventSource.CLOSED || !isClosed) {
          cleanup();
          reject(err);
        }
      };
    });
  },
};
