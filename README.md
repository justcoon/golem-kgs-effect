# Golem Knowledge Graph Service (golem-kgs-effect)

A durable, serverless Knowledge Graph and GraphRAG service built on [Golem Cloud](https://learn.golem.cloud) with TypeScript and [Effect](https://effect.website). It provides incremental document ingestion, semantic chunking, vector embeddings, entity/relation extraction, graph traversal, and hybrid search.

---

## Architecture

```mermaid
flowchart TD
    subgraph External["External Systems"]
        S3["AWS S3 / RustFS<br/>(Document Storage)"]
        Web["Public Web / Sitemaps<br/>(Documentation Sites)"]
        PG[("PostgreSQL + pgvector<br/>(Metadata, Vectors, Graph)")]
        LLM["Ollama / Embedding APIs<br/>(nomic-embed-text)"]
        Client["Frontend & Client Apps<br/>(Vue 3 / REST)"]
        MCPClient["AI & MCP Clients<br/>(Claude Desktop / Cursor / Inspector)"]
    end

    subgraph Golem["Golem Cloud Runtime (WASM Component)"]
        GW["Golem HTTP Gateway<br/>(Domain & Route Mounts on :9006)"]
        MCPGW["Golem MCP Gateway<br/>(Streamable HTTP on :9007)"]

        subgraph Agents["Agents & Tools"]
            S3Worker["S3IngestorTaskAgent<br/>(Durable Autonomous Worker by Resource)"]
            WebWorker["WebIngestorTaskAgent<br/>(Durable Autonomous Worker by Resource)"]
            Access["KnowledgeAccessAgent<br/>(Ephemeral Query & GraphRAG Gateway)"]
            Assistant["KnowledgeAssistantAgent<br/>(Durable Conversational Pi Agent)"]
            Tools["knowledge-tools<br/>(Public Golem Tools)"]
            WebUI["WebAssistant<br/>(Static Chat UI at /assistant)"]
            WebFE["WebFrontend<br/>(Built Vue 3 UI at /)"]
        end
    end

    Client -->|HTTP REST / SSE| GW
    MCPClient -->|Streamable HTTP /mcp| MCPGW
    MCPGW --> Tools
    Tools -->|RPC| Access
    GW --> Access
    GW --> Assistant
    GW --> WebUI
    GW --> WebFE
    GW --> S3Worker
    GW --> WebWorker

    Assistant -->|Pi Agent Tool Calls| Tools
    Assistant -->|"LLM Streaming / Chat"| LLM

    S3Worker -->|"Self-Scheduling via Host Timers"| S3Worker
    S3Worker -->|"Read Objects"| S3
    S3Worker -->|"Embeddings"| LLM
    S3Worker -->|"Store Chunks, Vectors, Entities, Edges"| PG

    WebWorker -->|"Self-Scheduling via Host Timers"| WebWorker
    WebWorker -->|"Fetch HTML & Sitemaps"| Web
    WebWorker -->|"Embeddings"| LLM
    WebWorker -->|"Store Chunks, Vectors, Entities, Edges"| PG

    Access -->|"Vector Search, Hybrid RRF, Graph Queries"| PG
    Access -->|"Synthesize Answers"| LLM
```

### Core Architecture Components

| System                           | Role                                                                                                                                                                                                                                                     |
| :------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Golem Cloud Runtime**          | WebAssembly host providing durable execution, automatic state recovery, transactional retry, and native HTTP routing.                                                                                                                                    |
| **PostgreSQL + pgvector**        | Persistent store for raw documents, text chunks, vector embeddings, entities, graph edges, and sync checkpoints (`@golemcloud/effect-golem/postgres`).                                                                                                   |
| **S3 Storage (RustFS / AWS S3)** | Source document repositories scanned incrementally using ETag and timestamp checkpoints with AWS SigV4 authorization.                                                                                                                                    |
| **Web / Documentation Sitemaps** | Public documentation sites and web pages discovered via `sitemap.xml` or seed URLs, fetched with native outbound HTTP and converted to semantic Markdown via `node-html-markdown` (preserving headings, lists, code blocks, tables, and resolved links). |
| **Ollama Embeddings**            | Generates 768-dimensional dense vector embeddings (`nomic-embed-text`) via OpenAI-compatible endpoints.                                                                                                                                                  |

---

## Ingestion & Pipeline Flow

The ingestion pipeline converts source documents into a dual-representation knowledge base: dense vector embeddings for semantic similarity and a typed knowledge graph for multi-hop relational traversal.

### Pipeline Flow Diagram

```mermaid
flowchart TD
    subgraph Ingress["1. Document Ingress"]
        S3["S3 Bucket / Object Storage"] -->|"Fetch markdown object"| RawDoc["Raw Document<br/>(RFC 4122 UUID v5, source, resourceName, sourceKey)"]
        Web["Public Web / Sitemaps"] -->|"Fetch HTML & convert to Markdown"| RawDoc
        RawDoc -->|"Save record"| DocDB[("PostgreSQL: documents table<br/>(Satisfies FK constraint for chunks)")]
    end

    subgraph Chunking["2. Semantic Chunking"]
        RawDoc -->|"Hierarchical markdown splitter"| Chunker["Document Chunker<br/>(Preserves heading breadcrumbs, size limits & overlap)"]
        Chunker -->|"Generates array"| Chunks["DocumentChunk[]"]
    end

    subgraph Processing["3. Parallel Processing Pipeline"]
        Chunks -->|"Chunk text batch"| LLM["LLM / Embedding Model<br/>(Ollama / OpenAI nomic-embed-text)"]
        LLM -->|"Dense vector output"| Vectors["768-dim Vector Embeddings"]

        Chunks -->|"Rule & pattern matching"| Extractor["Entity & Relation Extractor<br/>(Regex rules, technology dictionary & stopwords)"]
        Extractor -->|"Candidate triples"| Triples["Candidate Entities & Relations"]
    end

    subgraph Resolution["4. Resolution & Fusion"]
        Triples --> Fusion["Entity Resolution & Fusion<br/>(Alias normalization, deduplication & Bayesian confidence)"]
        Fusion --> CanonicalGraph["Canonical Entities & Edges"]
    end

    subgraph Persistence["5. Storage Persistence"]
        Chunks --> ChunkDB[("PostgreSQL: chunks table<br/>(pgvector embeddings + HNSW index)")]
        Vectors --> ChunkDB
        CanonicalGraph --> GraphDB[("PostgreSQL: entities & graph tables<br/>(entities, entity_aliases, edges)")]
    end
```

### Ingestion Flow Overview

```
 ┌────────────────┐
 │  Raw Document  │ Source object from S3 or Web page (UUID v5, resourceName, sourceKey, title, metadata)
 └───────┬────────┘
         │
         ▼
 ┌────────────────────────────────┐
 │ Document Storage (PostgreSQL)  │ DocumentRepository.saveDocument
 │                                │ (Satisfies chunks.document_id foreign key constraint)
 └───────┬────────────────────────┘
         │
         ▼
 ┌────────────────────────┐
 │ Document Chunker       │ Splits Markdown/text into overlapping chunks with header breadcrumbs
 └───────┬────────────────┘
         │
         ├───▶ DocumentChunk[]
         │
 ┌───────┴────────────────────────┐
 │ Processing Pipeline            │
 │  1. Embedding Generation       │───▶ LLM / Embedding Model (Ollama / OpenAI nomic-embed-text)
 │     (Vector Embeddings)        │     Produces 768-dimensional normalized vectors
 │  2. Entity/Relation Extraction │───▶ Linguistic patterns, technology dictionary & stopwords
 │     (Graph Triples)            │     Produces candidate entities, aliases & relations
 └───────┬────────────────────────┘
         │
         ▼
 ┌────────────────────────────────┐
 │ Entity Resolution & Fusion     │ Matches aliases, deduplicates canonical entities,
 │                                │ merges properties, updates Bayesian confidence scores
 └───────┬────────────────────────┘
         │
         ▼
 ┌────────────────────────────────┐
 │ Storage Persistence (PG Repos) │ ChunkRepository  ──▶ Chunks + pgvector embeddings
 │                                │ EntityRepository ──▶ Canonical entities & aliases
 │                                │ GraphRepository  ──▶ Directed relationships (edges)
 └────────────────────────────────┘
```

#### Key Pipeline Stages:

1. **Raw Document Ingress**: S3 objects (Markdown files) or public web pages (fetched via HTTP, stripped of navigation chrome and scripts, and converted to structured Markdown preserving heading hierarchies, lists, and tables via `node-html-markdown`) are assigned an RFC 4122 UUID v5 derived deterministically from `(source, resourceName, sourceKey)`. The document is persisted in the `documents` table first to satisfy foreign key constraints.
2. **Semantic Chunking**: Documents are split into semantic chunks respecting Markdown section hierarchy. Each chunk captures hierarchical heading breadcrumbs (e.g. `Architecture > Storage > Postgres`) for contextual relevance.
3. **LLM Embedding Invocation**: Chunk text is sent to an embedding model (e.g. `nomic-embed-text` via Ollama or OpenAI-compatible endpoint) generating normalized 768-dimensional vector embeddings.
4. **Entity & Relation Extraction**: Text chunks are parsed to identify domain entities, technology terms, acronyms, and semantic relationships using regex rules and linguistic patterns.
5. **Entity Resolution & Fusion**: Extracted candidates are matched against known aliases, canonicalized, deduplicated, and scored using Bayesian confidence fusion.
6. **Relational & Vector Persistence**: Chunks and embeddings are stored in the `chunks` table with pgvector HNSW indexing, while resolved entities and edges are stored in the graph schema for GraphRAG traversal.

### Relational & Graph Schema Design

The PostgreSQL storage layer enforces strict relational integrity, vector similarity search, and resource isolation:

- **`documents`**: Ingested source files keyed by deterministic RFC 4122 UUID v5 (`id VARCHAR(255) PRIMARY KEY`). Multi-tenant and multi-resource isolation is guaranteed by `CONSTRAINT uq_documents_source_resource_key UNIQUE (source, resource_name, source_key)`.
- **`chunks`**: Semantic markdown chunks referencing `documents(id) ON DELETE CASCADE` with `CONSTRAINT uq_chunks_document_chunk_index UNIQUE (document_id, chunk_index)`. Contains 768-dimensional `vector(768)` embeddings indexed with HNSW (`vector_cosine_ops`) alongside full-text search GIN indexing.
- **`entities`**: Canonical nodes identified by lowercase slug IDs (e.g. `golem-cloud`, `postgresql`), storing attributes in `properties JSONB` and metadata in `metadata JSONB`.
- **`entity_aliases`**: Alias-to-canonical lookup table keyed by `PRIMARY KEY (alias, entity_id)` referencing `entities(id) ON DELETE CASCADE`, indexed with trigram GIN for fuzzy matching.
- **`edges`**: Directed knowledge graph relationships keyed by natural compound primary key `PRIMARY KEY (source_id, target_id, relation_type)` referencing `entities(id) ON DELETE CASCADE`.
- **`entity_chunks`**: Provenance junction table keyed by composite `PRIMARY KEY (entity_id, chunk_id)` linking entities to source chunks for GraphRAG grounding.
- **`sync_checkpoints`**: Durable sync progress table keyed by `(source_type, resource_name)` tracking processed ETags, timestamps, and execution metrics.

---

## Agents & Core Architecture

The system is organized into four specialized Golem agents, public Golem tools, and a built-in web UI:

### 1. `S3IngestorTaskAgent` (Durable)

Dedicated worker agent executing the ETL pipeline for a specific S3 storage target (`main`, `legal`, `technical`). Supports **autonomous self-scheduling** via Golem native host timers (`.schedule(...)`) with durable logical stop and per-resource failure isolation. Also provides direct push webhook ingress. Discovers changed markdown files in S3 buckets using ETags and timestamps, generates embeddings, extracts entity/relation triples, and commits chunks and graph edges to PostgreSQL.

### 2. `WebIngestorTaskAgent` (Durable)

Dedicated worker agent executing the ETL pipeline for public web targets and documentation sitemaps (`golem-docs`, `effect-specs`). Supports **autonomous self-scheduling** via Golem native host timers (`.schedule(...)`) with durable logical stop and direct push webhook ingress. Discovers pages via `sitemap.xml` or seed URLs, strips navigation chrome, converts HTML to semantic Markdown, streams pages on the fly with $O(1)$ body memory, and commits chunks, embeddings, and graph triples directly to PostgreSQL.

### 3. `KnowledgeAccessAgent` (Ephemeral / Stateless)

High-throughput query and retrieval interface exposing GraphRAG question answering, hybrid vector/keyword search (RRF), entity resolution, topological neighborhood exploration, and shortest-path graph traversal. Configured with `mode: "ephemeral"` for concurrent, stateless execution.

### 4. `KnowledgeAssistantAgent` (Durable) & `knowledge-tools`

Durable, snapshotted conversational AI assistant powered by the Pi Agent runtime (`@earendil-works/pi-agent-core` / `@earendil-works/pi-ai`) and keyed by session ID (`/api/assistant/{id}`). It uses the public **`knowledge-tools`** (`Tool.toolDefinition` in [`src/tools/knowledge-tools.ts`](./src/tools/knowledge-tools.ts))—which are also exposed via MCP on port `9007`—to search documents, explore entities/neighborhoods, find paths, and run GraphRAG.

### 5. `WebAssistant` & `WebFrontend` (`HttpRouter`)

- **`WebAssistant`**: Built-in static web chat UI served directly from the Golem HTTP Gateway at **`/assistant`** ([`src/web.ts`](./src/web.ts), [`web/`](./web/)), featuring Durable Streams SSE responses, live tool activity cards, and a Knowledge Base Overview / Top Entities sidebar.
- **`WebFrontend`**: Serves the compiled Vue 3 + Vite application ([`frontend/dist/`](./frontend/dist/)) directly from the Golem HTTP Gateway at **`/`** ([`src/web.ts`](./src/web.ts)).

---

## HTTP Endpoints Quick Reference

| Agent                  | Function             | HTTP   | Route                                              | Description                                                         |
| :--------------------- | :------------------- | :----- | :------------------------------------------------- | :------------------------------------------------------------------ |
| `S3IngestorTaskAgent`  | `sync`               | `POST` | `/api/ingestion/s3/{resourceName}/sync`            | Incremental S3 ETL sync (embeddings, chunks, graph triples)         |
| `S3IngestorTaskAgent`  | `getStatus`          | `GET`  | `/api/ingestion/s3/{resourceName}/status`          | S3 sync metrics, execution status, and timestamps                   |
| `S3IngestorTaskAgent`  | `resetCursor`        | `POST` | `/api/ingestion/s3/{resourceName}/reset`           | Reset cursor to force full S3 rescan                                |
| `S3IngestorTaskAgent`  | `startSchedule`      | `POST` | `/api/ingestion/s3/{resourceName}/schedule/start`  | Start recurring synchronization via Golem host timer                |
| `S3IngestorTaskAgent`  | `stopSchedule`       | `POST` | `/api/ingestion/s3/{resourceName}/schedule/stop`   | Stop recurring synchronization                                      |
| `WebIngestorTaskAgent` | `sync`               | `POST` | `/api/ingestion/web/{resourceName}/sync`           | Incremental Web ETL sync (sitemaps, HTML-to-markdown, GraphRAG)     |
| `WebIngestorTaskAgent` | `getStatus`          | `GET`  | `/api/ingestion/web/{resourceName}/status`         | Web sync metrics, execution status, and timestamps                  |
| `WebIngestorTaskAgent` | `resetCursor`        | `POST` | `/api/ingestion/web/{resourceName}/reset`          | Reset cursor to force full Web rescan                               |
| `WebIngestorTaskAgent` | `startSchedule`      | `POST` | `/api/ingestion/web/{resourceName}/schedule/start` | Start recurring synchronization via Golem host timer                |
| `WebIngestorTaskAgent` | `stopSchedule`       | `POST` | `/api/ingestion/web/{resourceName}/schedule/stop`  | Stop recurring synchronization                                      |
| `KnowledgeAccessAgent` | `ask`                | `POST` | `/api/knowledge/ask`                               | GraphRAG question answering with synthesized markdown answer        |
| `KnowledgeAccessAgent` | `graphRag`           | `POST` | `/api/knowledge/graphrag`                          | GraphRAG context retrieval bundle (chunks, entities, relationships) |
| `KnowledgeAccessAgent` | `search`             | `POST` | `/api/knowledge/search`                            | Hybrid search combining pgvector cosine distance & full-text RRF    |
| `KnowledgeAccessAgent` | `searchEntities`     | `POST` | `/api/knowledge/entities/search`                   | Entity search and autocomplete by prefix, name, or alias            |
| `KnowledgeAccessAgent` | `getTopEntities`     | `POST` | `/api/knowledge/entities/top`                      | Top connected hub entities sorted by degree and freshness           |
| `KnowledgeAccessAgent` | `getNeighborhood`    | `POST` | `/api/knowledge/neighborhood`                      | Multi-hop topological graph traversal around seed entities          |
| `KnowledgeAccessAgent` | `findPaths`          | `POST` | `/api/knowledge/paths`                             | Relational shortest-path search between two entities                |
| `KnowledgeAccessAgent` | `getOverview`        | `GET`  | `/api/knowledge/overview`                          | Knowledge base statistics & supported sources summary               |
| `KnowledgeAccessAgent` | `getEntity`          | `GET`  | `/api/knowledge/entities/{id}`                     | Entity metadata, attributes, and known aliases                      |
| `KnowledgeAccessAgent`    | `getEntityDocuments` | `GET`  | `/api/knowledge/entities/{id}/documents`           | Summary list of all documents referencing an entity                 |
| `KnowledgeAccessAgent`    | `getDocument`        | `GET`  | `/api/knowledge/documents/{id}`                    | Raw document content, title, and metadata                           |
| `KnowledgeAssistantAgent` | `chat`               | `POST` | `/api/assistant/{id}/chat`                         | Synchronous conversational turn with the Pi Agent assistant         |
| `KnowledgeAssistantAgent` | `chatStream`         | `PUT`  | `/api/assistant/{id}/chat-stream`                  | Durable Streams SSE conversational turn and live tool activity      |
| `KnowledgeAssistantAgent` | `getHistory`         | `GET`  | `/api/assistant/{id}/history`                      | Retrieve persisted conversation history for a session               |
| `KnowledgeAssistantAgent` | `clearHistory`       | `POST` | `/api/assistant/{id}/clear-history`                | Clear conversation history for a session                            |
| `WebAssistant`            | Static UI            | `GET`  | `/assistant`                                       | Built-in web chat UI for `KnowledgeAssistantAgent`                  |
| `WebFrontend`             | Static UI            | `GET`  | `/`                                                | Built Vue 3 + Vite explorer (Ask, AI Assistant, Search, Graph)      |

---

## Model Context Protocol (MCP) Server

The public **`knowledge-tools`** Golem ToolDefinition ([`src/tools/knowledge-tools.ts`](./src/tools/knowledge-tools.ts)) is exposed via Golem's **Model Context Protocol (MCP)** Streamable HTTP transport on port **`9007`**. Any MCP-compliant client (Claude Desktop, Cursor, MCP Inspector, custom agents) can connect directly to:

```
http://localhost:9007/mcp
```

### Exposed MCP Tools (`knowledge-tools`)

All commands on `knowledge-tools` delegate to `KnowledgeAccessAgent` and are registered with descriptive schemas and hints:

| MCP Command            | Description                                                                   |
| :--------------------- | :---------------------------------------------------------------------------- |
| `search-knowledge`     | Search ingested documents using hybrid, semantic vector, or keyword search    |
| `search-entities`      | Search knowledge graph entities by name, alias, or keyword                    |
| `get-top-entities`     | List top connected hub entities sorted by connectivity degree                 |
| `get-entity`           | Look up an entity's details and properties by its exact ID                    |
| `get-entity-documents` | Retrieve summary list of all documents associated with an entity              |
| `get-neighborhood`     | Traverse and explore relationships and neighboring entities around an entity  |
| `find-paths`           | Find multi-hop relational paths connecting two entities in the graph          |
| `get-document`         | Retrieve raw document content and metadata by ID                              |
| `graph-rag`            | Execute GraphRAG retrieval returning structured context and formatted prompt  |
| `ask-knowledge`        | Ask a natural language question to get a synthesized answer with citations    |
| `get-overview`         | Read knowledge base statistics (document, chunk, entity, and edge counts)     |

### Client Configuration

#### Claude Desktop (`claude_desktop_config.json`)

Configure Claude Desktop to access your Golem Knowledge Graph:

```json
{
  "mcpServers": {
    "golem-kgs": {
      "url": "http://localhost:9007/mcp"
    }
  }
}
```

#### MCP Inspector (Interactive Testing)

Test tools, inspect schema definitions, and execute invocations in the browser:

```bash
npx @modelcontextprotocol/inspector
```

Connect using transport **Streamable HTTP** with URL `http://localhost:9007/mcp`.

---

## Configuration (`golem.yaml`)

Configuration is managed declaratively through [`golem.yaml`](./golem.yaml) using typed schemas parsed by [`AppAgentConfig`](./src/config/agent-config.ts). Configuration is split into **secrets** (credentials and keys) under `secretDefaults` and **public component settings** under `components.<component>.config`. Values support mustache-style `{{ ENV_VAR }}` interpolation from `.env` or shell environment variables.

### 1. Database & Embeddings Configuration

```yaml
secretDefaults:
  local:
    db:
      user: "{{ POSTGRES_USER }}"
      password: "{{ POSTGRES_PASSWORD }}"
    embedding:
      apiKey: "{{ EMBEDDING_API_KEY }}"

components:
  golem-kgs-effect:effect-main:
    config:
      db:
        host: "{{ POSTGRES_HOST }}"
        db: "{{ POSTGRES_DB }}"
        port: "{{ POSTGRES_PORT }}"
      embedding:
        api_base: "{{ EMBEDDING_API_BASE }}"
        model: "{{ EMBEDDING_MODEL }}"
```

### 2. S3 Storage Resources

Configured under `secretDefaults.local.resources.s3` as an array of named storage targets:

```yaml
secretDefaults:
  local:
    resources:
      s3:
        - name: "main"
          endpoint: "{{ S3_ENDPOINT_URL }}"
          region: "{{ AWS_DEFAULT_REGION }}"
          bucket: "golem-documents"
          prefixes:
            - "general/"
          accessKeyId: "{{ AWS_ACCESS_KEY_ID }}"
          secretAccessKey: "{{ AWS_SECRET_ACCESS_KEY }}"
        - name: "legal"
          endpoint: "{{ S3_ENDPOINT_URL }}"
          region: "{{ AWS_DEFAULT_REGION }}"
          bucket: "legal-docs"
          accessKeyId: "{{ AWS_ACCESS_KEY_ID }}"
          secretAccessKey: "{{ AWS_SECRET_ACCESS_KEY }}"
```

- **`name`**: Unique resource identifier used by `S3IngestorTaskAgent` (e.g. `/api/ingestion/s3/{resourceName}/sync`).
- **`endpoint` / `region`**: S3-compatible service URL (RustFS, MinIO, or AWS S3) and region.
- **`bucket` / `prefixes`**: Target bucket and optional key prefixes to scan incrementally.
- **`accessKeyId` / `secretAccessKey`**: S3 credentials (authenticated with AWS SigV4).

### 3. Web & Documentation Resources

Configured under `secretDefaults.local.resources.web` as an array of named web targets:

```yaml
secretDefaults:
  local:
    resources:
      web:
        - name: "golem-docs"
          baseUrl: "https://learn.golem.cloud"
          sitemapUrl: "https://learn.golem.cloud/sitemap.xml"
          includePatterns:
            - "^https://learn\\.golem\\.cloud/.*"
          excludePatterns:
            - "^https://learn\\.golem\\.cloud/api/.*"
        - name: "effect-specs"
          baseUrl: "https://raw.githubusercontent.com"
          seedUrls:
            - "https://raw.githubusercontent.com/golemcloud/effect-golem/main/README.md"
            - "https://raw.githubusercontent.com/golemcloud/golem/main/README.md"
```

- **`name`**: Unique resource identifier used by `WebIngestorTaskAgent` (e.g. `/api/ingestion/web/{resourceName}/sync`).
- **`baseUrl`**: Base domain URL for resolving relative links and page discovery.
- **`sitemapUrl`**: Optional URL to an XML sitemap or nested sitemap index for automated URL discovery.
- **`seedUrls`**: Optional list of explicit entrypoint URLs to crawl directly.
- **`includePatterns`**: Optional regex patterns; only matching URLs will be fetched and processed.
- **`excludePatterns`**: Optional regex patterns to bypass unwanted routes (e.g. API docs, binary downloads).
- **`headers`**: Optional custom HTTP request headers (e.g. `User-Agent`, authorization).

### 4. Entity & Relation Extraction Rules

Configured under `components.golem-kgs-effect:effect-main.config.extraction`:

```yaml
components:
  golem-kgs-effect:effect-main:
    config:
      extraction:
        # Co-occurrence Edge Extraction
        cooccurrence:
          enabled: true
          window: "sentence" # Proximity window: "sentence" or "chunk"
          confidence: 0.75 # Default edge confidence score
          relation: "CO_OCCURS_WITH"
          maxEdgesPerChunk: 25 # Maximum co-occurrence relationships per chunk

        # Domain Dictionary & Canonical Entity Aliases
        dictionary:
          - alias: "golem"
            canonical: "Golem Cloud"
          - alias: "effect"
            canonical: "Effect-TS"
          - alias: "postgresql"
            canonical: "PostgreSQL"
          - alias: "postgres"
            canonical: "PostgreSQL"
          - alias: "pgvector"
            canonical: "pgvector"

        # Phrase-Based Relation Extraction Patterns
        relationPatterns:
          - relation: "DEPENDS_ON"
            confidence: 0.85
            phrases:
              - "depends on"
              - "requires"
              - "relies on"
              - "uses"
          - relation: "AUTHORED_BY"
            confidence: 0.90
            phrases:
              - "authored by"
              - "written by"
              - "created by"
          - relation: "PART_OF"
            confidence: 0.85
            phrases:
              - "is part of"
              - "belongs to"

        # Stopwords (Exclusions from Title-Case Entity Extraction)
        stopwords:
          - "Table Of"
          - "The Following"
          - "For Example"
          - "In Addition"
```

### 5. HTTP API Gateway Deployment

Configured under `httpApi.deployments.local`:

```yaml
httpApi:
  deployments:
    local:
      - domain: localhost:9006
        agents:
          KnowledgeAccessAgent: {}
          KnowledgeAssistantAgent: {}
          S3IngestorTaskAgent: {}
          WebIngestorTaskAgent: {}
          WebAssistant: {}
          WebFrontend: {}
```

Routes all agent APIs, `WebFrontend` (`http://localhost:9006/`), and `WebAssistant` (`http://localhost:9006/assistant`) through a unified HTTP reverse proxy on `http://localhost:9006`.

### 6. Model Context Protocol (MCP) Server Deployment

Configured under `mcp.deployments.local`:

```yaml
tools:
  knowledge-tools:
    component: golem-kgs-effect:effect-main

mcp:
  deployments:
    local:
      - domain: localhost:9007
        tools:
          knowledge-tools:
            ownerComponent: golem-kgs-effect:effect-main
```

Exposes `knowledge-tools` as an MCP server with Streamable HTTP transport on port `9007` (`http://localhost:9007/mcp`).

> [!NOTE]
> **Database Permission Card (`initialCard`):** `components.golem-kgs-effect:effect-main.initialCard` includes `"rdbms(?env) @ ?agent : unanalyzed : database(golem_kg)"` alongside the default grants so PostgreSQL queries using pgvector operators (`<=>`) are authorized by Golem's SQL analyzer.

### 7. Environment Variables Reference

| Variable                | Description                          | Default / Local Example     |
| :---------------------- | :----------------------------------- | :-------------------------- |
| `POSTGRES_HOST`         | PostgreSQL hostname / IP             | `127.0.0.1`                 |
| `POSTGRES_PORT`         | PostgreSQL port                      | `5432`                      |
| `POSTGRES_DB`           | Target database name                 | `golem_kg`                  |
| `POSTGRES_USER`         | Database user                        | `golem_user`                |
| `POSTGRES_PASSWORD`     | Database password                    | `golem_password`            |
| `S3_ENDPOINT_URL`       | S3 API endpoint URL                  | `http://127.0.0.1:9000`     |
| `AWS_DEFAULT_REGION`    | S3 region identifier                 | `us-east-1`                 |
| `AWS_ACCESS_KEY_ID`     | S3 access key ID                     | `rustfsadmin`               |
| `AWS_SECRET_ACCESS_KEY` | S3 secret access key                 | `rustfsadmin123`            |
| `EMBEDDING_API_BASE`    | OpenAI-compatible embedding base URL | `http://127.0.0.1:11434/v1` |
| `EMBEDDING_MODEL`       | Embedding model identifier           | `nomic-embed-text`          |
| `EMBEDDING_API_KEY`     | Embedding service API key            | `ollama`                    |
| `LLM_API_BASE`          | OpenAI-compatible LLM base URL       | `http://127.0.0.1:11434/v1` |
| `LLM_MODEL`             | LLM identifier (Ollama / OpenRouter) | `qwen2.5:1.5b`              |
| `LLM_API_KEY`           | LLM service API key                  | `ollama`                    |
| `LLM_USE_FOR_ASK`       | Enable LLM for `/ask` by default     | `false`                     |

---

## Getting Started

### Prerequisites

- Node.js >= 20
- Docker Desktop
- [Golem CLI](https://learn.golem.cloud/install) >= 1.6.5
- Ollama with `nomic-embed-text` (embeddings) and `qwen2.5:1.5b` or `llama3.2:3b` (question-answering synthesis):
  ```bash
  ollama pull nomic-embed-text
  ollama pull qwen2.5:1.5b
  ```

> [!TIP]
> **Using Gemini, OpenRouter, or Other External Providers:**
> - **Google Gemini:** Set `LLM_API_BASE=https://generativelanguage.googleapis.com/v1beta/openai`, `LLM_MODEL=gemini-2.5-flash` (or another `gemini-*` model), and your Gemini `LLM_API_KEY`. `KnowledgeAssistantAgent` automatically uses Pi AI's native Google provider for `gemini-*` models, while `KnowledgeAccessAgent.ask` uses the OpenAI-compatible endpoint.
> - **OpenRouter / OpenAI-compatible:** Point `LLM_API_BASE` to `https://openrouter.ai/api/v1`, set `LLM_MODEL` to e.g. `meta-llama/llama-3.2-3b-instruct:free`, and supply your `LLM_API_KEY`.

### 1. Start Infrastructure

Start PostgreSQL with pgvector, RustFS (S3 storage), Ollama, and the complete OpenTelemetry observability suite (OTel Collector, Jaeger, Prometheus, Grafana):

```bash
docker compose up -d
```

### 2. Configure Environment

Copy and inspect `.env`:

```bash
cp .env.example .env
```

Ensure endpoints point to `127.0.0.1` on macOS to avoid IPv6 resolution issues:

```env
POSTGRES_HOST=127.0.0.1
POSTGRES_PORT=5432
S3_ENDPOINT_URL=http://127.0.0.1:9000
EMBEDDING_API_BASE=http://127.0.0.1:11434/v1
EMBEDDING_MODEL=nomic-embed-text
LLM_API_BASE=http://127.0.0.1:11434/v1
LLM_MODEL=qwen2.5:1.5b
LLM_API_KEY=ollama
LLM_USE_FOR_ASK=false
OTLP_ENDPOINT=http://localhost:4318
```

### 3. Build and Deploy

```bash
# Install dependencies & run tests
npm install
npm test

# Deploy to local Golem cluster
set -a && source .env && set +a
golem deploy --redeploy-agents --yes
```

#### Run End-to-End (E2E) Tests in Isolated Environment

The project includes an automated, isolated end-to-end test pipeline running in a dedicated Docker Compose stack (`docker-compose.e2e.yml`) with its own PostgreSQL, RustFS S3, and containerized Golem server (`Dockerfile.golem-server`):

```bash
# Automated one-shot runner: spins up clean stack, builds, deploys, runs E2E tests, and tears down
./run_e2e_test.sh

# Or run E2E test suite against an active test server (requires .env.e2e loaded)
npm run test:e2e
```

The E2E test runner exercises the entire pipeline end-to-end across 7 test suites:

1. **Gateway Connectivity & Agent Initialization**: Verifies HTTP gateway connectivity and status for `KnowledgeAccessAgent` and `S3IngestorTaskAgent`.
2. **S3 Ingestion & Checkpointing**: Triggers S3 sync, polls completion, verifies document/entity persistence in PostgreSQL, and verifies incremental checkpointing skips unchanged files.
3. **Event-Driven Webhook Ingestion**: Invokes direct task agent webhooks (`/webhook`) and verifies on-demand indexing and document retrieval.
4. **Multi-Modal Search**: Validates hybrid search with Reciprocal Rank Fusion (RRF), vector semantic search, and keyword search.
5. **Knowledge Graph Traversal**: Validates degree centrality hub entity listing, entity name/alias search, and 2-hop neighborhood exploration.
6. **GraphRAG Context Retrieval & Synthesis**: Tests grounded context bundle retrieval and answer synthesis with citations via the `/ask` endpoint.
7. **Model Context Protocol (MCP) Streamable HTTP Invocations**: Verifies MCP session handshake (`initialize`), dynamic tool discovery (`tools/list` exposing `KnowledgeAccessAgent` tools), and live tool execution (`tools/call` for `search` and `ask`).

The Golem HTTP Gateway will be active on **`http://localhost:9006`**, and the Golem MCP Gateway will be active on **`http://localhost:9007/mcp`**.

### 4. Observability & OpenTelemetry (Tracing & Metrics)

The system includes native OpenTelemetry integration powered by Golem's built-in `golem-otlp-exporter` (version `1.5.0`) plugin in `golem.yaml`. It streams automatic invocation spans, database query operations (`sql.execute`), log correlations, and runtime metrics without requiring third-party Node.js SDKs in the WebAssembly component.

| Service            | Protocol / Port           | Default URL                                      | Purpose                                                                    |
| ------------------ | ------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------- |
| **Jaeger UI**      | HTTP `16686`              | [http://localhost:16686](http://localhost:16686) | Distributed tracing waterfall, latency profiling, and database query spans |
| **Prometheus**     | HTTP `9090`               | [http://localhost:9090](http://localhost:9090)   | Time-series metrics engine scraping Golem runtime counters and gauges      |
| **Grafana**        | HTTP `3000`               | [http://localhost:3000](http://localhost:3000)   | Unified dashboards pre-provisioned with Jaeger & Prometheus datasources    |
| **OTel Collector** | HTTP `4318` / gRPC `4317` | `http://localhost:4318`                          | Ingestion endpoint receiving OTLP signals from Golem                       |

> [!NOTE]
> **E2E Test Isolation:** When running `./run_e2e_test.sh`, the deployment activates the `test` preset (`pluginsMergeMode: replace`, `plugins: []`), ensuring that automated tests run in complete isolation with zero telemetry overhead or external collector dependencies.

### 5. Access the Frontend & WebAssistant

[`deploy.sh`](./deploy.sh) automatically builds [`frontend/`](./frontend/) into `frontend/dist/` before running `golem deploy`, so once deployed the full Vue 3 UI (Ask, AI Assistant, Hybrid Search, and Knowledge Graph) is served directly by Golem at:

- **`http://localhost:9006/`** (`WebFrontend`)
- **`http://localhost:9006/assistant`** (`WebAssistant` standalone chat UI)

For local frontend development with Vite hot-module reloading, you can also run:

```bash
cd frontend
npm install
npm run dev
```

and open **`http://localhost:5173`** (see [Frontend Documentation](./frontend/README.md) for details).

---

## Example Usage

### Synchronize S3 Documents

```bash
# Immediate incremental sync
curl -X POST 'http://localhost:9006/api/ingestion/s3/main/sync' \
  -H 'Content-Type: application/json' \
  -d '{"force": false}'

# Start autonomous recurring sync every 300 seconds using Golem host timer
curl -X POST 'http://localhost:9006/api/ingestion/s3/main/schedule/start' \
  -H 'Content-Type: application/json' \
  -d '{"intervalSeconds": 300}'

# Stop recurring sync
curl -X POST 'http://localhost:9006/api/ingestion/s3/main/schedule/stop'

# Inspect S3 ingestion metrics, checkpoints, and schedule status
curl -s 'http://localhost:9006/api/ingestion/s3/main/status'
```

### Synchronize Web Documentation Pages

```bash
# Trigger web crawl and ingestion sync
curl -X POST 'http://localhost:9006/api/ingestion/web/golem-docs/sync' \
  -H 'Content-Type: application/json' \
  -d '{"force": false}'

# Start autonomous recurring crawl every 600 seconds using Golem host timer
curl -X POST 'http://localhost:9006/api/ingestion/web/golem-docs/schedule/start' \
  -H 'Content-Type: application/json' \
  -d '{"intervalSeconds": 600}'

# Stop recurring crawl
curl -X POST 'http://localhost:9006/api/ingestion/web/golem-docs/schedule/stop'

# Inspect web ingestion metrics and checkpoints
curl -s 'http://localhost:9006/api/ingestion/web/golem-docs/status'

# Reset cursor to force full re-index
curl -X POST 'http://localhost:9006/api/ingestion/web/golem-docs/reset'
```

### Direct Webhook Ingress

```bash
# Push change event directly to S3 worker agent
curl -X POST 'http://localhost:9006/api/ingestion/s3/main/webhook' \
  -H 'Content-Type: application/json' \
  -d '{
    "action": "s3:ObjectCreated:Put",
    "force": false
  }'
```

### GraphRAG Question Answering

Answers natural language questions grounded in retrieved document chunks and knowledge graph relationships. Synthesizes coherent, cited answers using an LLM (e.g. `qwen2.5:1.5b` or `llama3.2:3b` via Ollama, or OpenRouter) with automatic fallback to deterministic synthesis if the LLM is unavailable. Formatted in clean GitHub-Flavored Markdown with source citations, key entity highlights, and relationship insights ready for rich display in frontend and MCP clients.

> [!NOTE]
>
> - `generateAnswer` defaults to `false` to provide ultra-fast retrieval responses without answer synthesis latency. Pass `"generateAnswer": true` in the request body to generate an answer.
> - When generating an answer, whether the LLM is used is controlled by the secret configuration `llm.useForAsk` (defaults to `false` in `.env`, using deterministic template generation).
> - Because `llm.useForAsk` is backed by a **Golem Secret**, operators can dynamically toggle LLM synthesis live via CLI without redeploying:
>   ```bash
>   golem secret update-value llm.useForAsk --secret-value 'true'   # Enable LLM
>   golem secret update-value llm.useForAsk --secret-value 'false'  # Disable LLM
>   ```

```bash
curl -s --url 'http://localhost:9006/api/knowledge/ask' \
  -H 'Content-Type: application/json' \
  -d '{
    "query": "What is Golem Cloud and how does it achieve durable execution?",
    "topK": 5,
    "maxHops": 2,
    "generateAnswer": true
  }'
```

You can also run the automated test script to verify both direct LLM connectivity and the `/ask` synthesis endpoint:

```bash
# Test direct Ollama / OpenRouter LLM call and Golem /ask endpoint
./test_llm_call.sh --mode all --question "What is Golem Cloud?"
```

### Hybrid Search

```bash
curl -s --url 'http://localhost:9006/api/knowledge/search' \
  -H 'Content-Type: application/json' \
  -d '{
    "query": "database optimization",
    "limit": 5,
    "searchType": "hybrid"
  }'
```

### Knowledge Base Overview

```bash
curl -s http://localhost:9006/api/knowledge/overview
```

### Entity Search & Autocomplete

```bash
curl -s --url 'http://localhost:9006/api/knowledge/entities/search' \
  -H 'Content-Type: application/json' \
  -d '{
    "query": "postgres",
    "limit": 5
  }'
```

### Entity Neighborhood Traversal

```bash
curl -s --url 'http://localhost:9006/api/knowledge/neighborhood' \
  -H 'Content-Type: application/json' \
  -d '{
    "entityId": "PostgreSQL",
    "maxDepth": 2,
    "minConfidence": 0.7
  }'
```

### Relational Path Finding

```bash
curl -s --url 'http://localhost:9006/api/knowledge/paths' \
  -H 'Content-Type: application/json' \
  -d '{
    "sourceEntityId": "PostgreSQL",
    "targetEntityId": "Golem Cloud",
    "maxDepth": 3,
    "direction": "BOTH"
  }'
```

### GraphRAG Context Bundle Retrieval

```bash
curl -s --url 'http://localhost:9006/api/knowledge/graphrag' \
  -H 'Content-Type: application/json' \
  -d '{
    "query": "How does Golem Cloud use PostgreSQL for state storage?",
    "topK": 5,
    "maxHops": 2
  }'
```

### Entity Related Documents

```bash
# Retrieve summary list of all documents linked to an entity
curl -s http://localhost:9006/api/knowledge/entities/golem-cloud/documents
```

### Test MCP Server with MCP Inspector

```bash
# Launch MCP Inspector in browser
npx @modelcontextprotocol/inspector
```

In the MCP Inspector UI, connect with:

- **Transport**: `Streamable HTTP`
- **URL**: `http://localhost:9007/mcp`
