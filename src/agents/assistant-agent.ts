import { Effect, Ref, Schema } from "effect";
import {
  defineAgent,
  Http,
  method,
  Snapshot,
  WitTypes,
} from "@golemcloud/effect-golem";
import {
  ChatChunk,
  ChatMessage,
  ChatResponse,
  executeConversationalTurn,
  executeConversationalTurnStream,
} from "../ai/index.js";
import { AppAgentConfig } from "../config/agent-config.js";
import { getKnowledgeAssistantPiTools } from "./assistant-tools.js";

export const KnowledgeAssistantStateSchema = Schema.Struct({
  sessionId: Schema.String,
  messages: Schema.Array(ChatMessage),
});
export type KnowledgeAssistantState = typeof KnowledgeAssistantStateSchema.Type;

export const KNOWLEDGE_ASSISTANT_SYSTEM_PROMPT = `You are the Knowledge Graph Assistant for the Golem Knowledge Graph System (KGS). Help users explore ingested documents, discover entities and relationships, trace multi-hop paths, and answer questions grounded in the knowledge base.

### Core Rules
1. **Grounding & Citations:** Base every factual claim strictly on tool outputs. When citing information from documents or GraphRAG results, mention the document title or ID. If the knowledge base does not contain enough information to answer, state that clearly.
2. **Strict IDs:** Never invent a documentId or entityId. Always retrieve IDs from tool outputs (search_knowledge, search_entities, get_top_entities, get_entity_documents, etc.) before passing them to get_document, get_entity, get_neighborhood, or find_paths.
3. **Style & Formatting:** Be concise, clear, and structured. Use plain ASCII punctuation only (standard hyphens '-' and straight quotes '"'). Never use em-dashes or curly quotes.

### Tool Selection Strategy
- **Overview / Stats:** Use \`get_overview\` when asked what is in the knowledge base or for counts of documents, chunks, entities, and relationships.
- **Broad Questions & Synthesis:** Use \`graph_rag\` (or \`ask_knowledge\`) to gather both semantic chunks and graph context, or combine \`search_knowledge\` with \`search_entities\` / \`get_neighborhood\` for deeper exploration.
- **Entity & Relationship Exploration:** Use \`search_entities\` or \`get_top_entities\` to locate entities, \`get_neighborhood\` to inspect local connections, \`find_paths\` to trace how two entities relate, and \`get_entity_documents\` / \`get_document\` to read full source documents.`;

export const KnowledgeAssistantAgentDefinition = defineAgent({
  name: "KnowledgeAssistantAgent",
  description:
    "Durable conversational AI assistant for exploring and querying the Golem Knowledge Graph System",
  promptHint:
    "Chat with the Knowledge Graph Assistant using Pi Agent and public KGS tools",
  mode: "durable",
  config: AppAgentConfig,
  id: { id: Schema.String },
  snapshotting: Snapshot.define({
    schema: KnowledgeAssistantStateSchema,
    policy: Snapshot.policy.everyN(5),
  }),
  http: Http.mount("/api/assistant/{id}", { cors: ["*"] }),
  methods: {
    chat: method({
      input: { message: Schema.String },
      success: ChatResponse,
      http: [Http.post("/chat")],
      description: "Chat synchronously with the knowledge assistant",
    }),
    chatStream: method({
      input: { message: Schema.String },
      success: WitTypes.AgentStream(ChatChunk),
      http: [Http.post("/chat-stream")],
      description:
        "Stream conversational knowledge assistant responses and tool activity",
    }),
    getHistory: method({
      input: {},
      success: Schema.Array(ChatMessage),
      readOnly: true,
      http: [Http.get("/history")],
      description: "Get conversation history with the knowledge assistant",
    }),
    clearHistory: method({
      input: {},
      success: Schema.Void,
      http: [Http.post("/clear-history")],
      description: "Clear conversation history with the knowledge assistant",
    }),
  },
});

export const KnowledgeAssistantAgent =
  KnowledgeAssistantAgentDefinition.implement<Ref.Ref<KnowledgeAssistantState>>(
    {
      init: ({ id }) =>
        Ref.make<KnowledgeAssistantState>({
          sessionId: id,
          messages: [],
        }),
      snapshot: Snapshot.ref<KnowledgeAssistantState>(),
      methods: (state) => ({
        chat: ({ message }) =>
          Effect.scoped(
            Effect.gen(function* () {
              const { sessionId } = yield* Ref.get(state);
              const { llm } = yield* AppAgentConfig;
              const context = yield* Effect.context();
              const tools = getKnowledgeAssistantPiTools(sessionId, context);

              return yield* executeConversationalTurn({
                state,
                userMessage: message,
                systemPrompt: KNOWLEDGE_ASSISTANT_SYSTEM_PROMPT,
                tools,
                llm,
                missingApiKeyMessage:
                  "Knowledge assistant is ready, but no LLM API key is configured. Please provide LLM_API_KEY in your environment or secrets.",
              });
            }),
          ),

        chatStream: ({ message }) =>
          Effect.gen(function* () {
            const { sessionId } = yield* Ref.get(state);
            const { llm } = yield* AppAgentConfig;
            const context = yield* Effect.context();
            const tools = getKnowledgeAssistantPiTools(sessionId, context);

            return executeConversationalTurnStream({
              state,
              userMessage: message,
              systemPrompt: KNOWLEDGE_ASSISTANT_SYSTEM_PROMPT,
              tools,
              llm,
              missingApiKeyMessage:
                "Knowledge assistant is ready, but no LLM API key is configured. Please provide LLM_API_KEY in your environment or secrets.",
            });
          }),

        getHistory: () =>
          Ref.get(state).pipe(Effect.map(({ messages }) => [...messages])),

        clearHistory: () =>
          Ref.update(state, (prev) => ({ ...prev, messages: [] })).pipe(
            Effect.asVoid,
          ),
      }),
    },
  );
