# Feature Plan: Knowledge Assistant Agent & Public KGS Tools

- **Feature ID / Slug**: `knowledge-assistant-agent`
- **Date**: 2026-12-20
- **Status**: Draft

---

## 1. Overview & Goals

Introduce a durable, conversational **`KnowledgeAssistantAgent`** for the Golem Knowledge Graph System (`golem-kgs-effect`) powered by the Pi Agent runtime (`@earendil-works/pi-agent-core` and `@earendil-works/pi-ai`), reusing the `src/ai/` framework from `golem-shopping-effect`.

In addition, expose core Knowledge Graph operations as **public Golem Tools** (`Tool.toolDefinition(...)`) so they can be invoked externally (via Golem CLI, MCP, or other components) **and** consumed internally by `KnowledgeAssistantAgent` via `golemToolToPiAgentTools`.

### Goals

- Reuse and adapt the `src/ai/` Pi Agent module from `golem-shopping-effect` (`agent-loop.ts`, `models-provider.ts`, `pi-tools.ts`, `tool-generator.ts`, `error-formatter.ts`, `ai-schema.ts`).
- Define public Golem Tools in `src/tools/`:
  - `knowledge-tools`: search, entity lookup/search, top entities, neighborhood traversal, path finding, document retrieval, GraphRAG, ask, and overview.
- Implement `KnowledgeAssistantAgent` as a durable, snapshotted Golem agent with `chat`, `chatStream`, `getHistory`, and `clearHistory` HTTP/RPC methods.
- Add `WebAssistant` (`HttpRouter` static file server at `/assistant`) serving a web chat UI (`web/assistant.html`, `web/assets/*`) backed by `KnowledgeAssistantAgent` and `KnowledgeAccessAgent`.
- Register `knowledge-tools`, `KnowledgeAssistantAgent`, `WebAssistant`, and MCP tool deployments in `golem.yaml` and `src/main.ts`.
- Add unit tests covering tool adaptation, message history reconstruction, and assistant wiring.

### Non-Goals

- Exposing `ingestion-tools` (S3/Web ingestion status or sync triggers) publicly or to the assistant for now.
- Replacing `KnowledgeAccessAgent` (it remains the stateless ephemeral gateway; `knowledge-tools` delegates to it).

---

## 2. Architecture & Technical Design

```mermaid
flowchart LR
    External["External Clients / MCP / CLI"] -->|Golem Tools / MCP| Tools
    User["User / HTTP Client"] -->|"/api/assistant/{id}/chat(-stream)"| Assistant["KnowledgeAssistantAgent (durable)"]
    Assistant -->|"Pi Agent Loop (src/ai)"| LLM["LLM Provider (Gemini / OpenRouter / OpenAI-compat)"]
    Assistant -->|"golemToolToPiAgentTools()"| Tools["Public Golem Tools (src/tools)"]
    Tools -->|RPC| Access["KnowledgeAccessAgent (ephemeral)"]
```

### Key Decisions

1. **Reuse `src/ai/` from `golem-shopping-effect` with `AppAgentConfig` adaptation**:
   - `golem-kgs-effect` already defines `AppAgentConfig` with `llm: { api_base, model, apiKey, useForAsk }` in [`src/config/schema.ts`](../../src/config/schema.ts) and [`golem.yaml`](../../golem.yaml).
   - Instead of introducing a separate `LlmConfigSchema`, `resolveLlmConfig` in `src/ai/agent-loop.ts` will accept `AppAgentConfig`'s `llm` shape (`api_base`, `model`, `Redacted.value(apiKey)`), mapping `api_base` to `apiUrl` for `setupModelsAndProvider`.
   - Helper utilities (`getCurrentDatetimeIso`, `safeJsonStringify`, `schemaToJsonSchema`) from `golem-shopping-effect/src/common/models.ts` will be placed in `src/utils/ai-helpers.ts` so `src/ai/` remains cleanly decoupled.

2. **Public Golem Tools as the Single Source of Truth (`src/tools/`)**:
   - Defining `knowledgeTools` with `Tool.toolDefinition(...)` makes it a first-class public Golem tool (exportable from `src/main.ts`, declarable in `golem.yaml` `tools:` and `mcp.deployments`).
   - `KnowledgeAssistantAgent` converts this exact tool definition into Pi `AgentTool` instances using `golemToolToPiAgentTools(...)` with domain-specific `formatSummary` formatters, avoiding duplicate tool definitions or schemas.

3. **Durable Conversational State with Snapshotting**:
   - `KnowledgeAssistantAgent` uses `mode: "durable"`, keyed by `{ id: Schema.String }` (session/conversation ID), storing `{ sessionId, messages: ChatMessage[] }` in `Ref.Ref<KnowledgeAssistantState>` with `Snapshot.policy.everyN(5)`.
   - Provides both synchronous `chat` (`POST /api/assistant/{id}/chat`) and streaming `chatStream` (`POST /api/assistant/{id}/chat-stream` returning `WitTypes.AgentStream(ChatChunk)`), plus `getHistory` (`readOnly: true`) and `clearHistory`.

---

## 3. Proposed Changes & File Impact

| Action     | File Path                                                                                  | Description                                                                   |
| :--------- | :----------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------- |
| `[MODIFY]` | [`package.json`](../../package.json)                                                       | Add `@earendil-works/pi-agent-core`, `@earendil-works/pi-ai`, `@sinclair/typebox` |
| `[NEW]`    | [`src/utils/ai-helpers.ts`](../../src/utils/ai-helpers.ts)                                 | `getCurrentDatetimeIso`, `safeJsonStringify`, `schemaToJsonSchema`            |
| `[NEW]`    | [`src/ai/ai-schema.ts`](../../src/ai/ai-schema.ts)                                         | `ChatRole`, `ChatMessage`, `ChatChunk`, `ChatRequest`, `ChatResponse`, `ToolCallRecord` |
| `[NEW]`    | [`src/ai/error-formatter.ts`](../../src/ai/error-formatter.ts)                             | LLM/HTTP error mapping, `fixMojibake`, `formatUnknownError`                   |
| `[NEW]`    | [`src/ai/models-provider.ts`](../../src/ai/models-provider.ts)                             | `setupModelsAndProvider` (OpenRouter, Google Gemini, dynamic OpenAI-compat)   |
| `[NEW]`    | [`src/ai/tool-generator.ts`](../../src/ai/tool-generator.ts)                               | `createAssistantTool`, `createToolFromAgentMethod`, `createToolsFromAgent`    |
| `[NEW]`    | [`src/ai/pi-tools.ts`](../../src/ai/pi-tools.ts)                                           | `toPiAgentTool`, `createPiAgentTools`, `golemToolToPiAgentTools`              |
| `[NEW]`    | [`src/ai/agent-loop.ts`](../../src/ai/agent-loop.ts)                                       | `executeAgentChatTurn`, `executeAgentChatTurnStream`, `executeConversationalTurn`, `executeConversationalTurnStream` |
| `[NEW]`    | [`src/ai/index.ts`](../../src/ai/index.ts)                                                 | Barrel exports for `src/ai`                                                   |
| `[NEW]`    | [`src/tools/knowledge-tools.ts`](../../src/tools/knowledge-tools.ts)                       | Public `knowledge-tools` Golem `ToolDefinition` delegating to `KnowledgeAccessAgent` |
| `[NEW]`    | [`src/tools/index.ts`](../../src/tools/index.ts)                                           | Barrel exports + `void Tool.client` linkage                                   |
| `[NEW]`    | [`src/agents/assistant-tools.ts`](../../src/agents/assistant-tools.ts)                     | Adapts `knowledgeTools` to Pi `AgentTool[]` with summaries                    |
| `[NEW]`    | [`src/agents/assistant-agent.ts`](../../src/agents/assistant-agent.ts)                     | `KnowledgeAssistantAgentDefinition` & `KnowledgeAssistantAgent` implementation |
| `[MODIFY]` | [`src/agents/index.ts`](../../src/agents/index.ts)                                         | Export `KnowledgeAssistantAgent`                                              |
| `[NEW]`    | [`src/web.ts`](../../src/web.ts)                                                           | `HttpRouter` definition for `WebAssistant` mounted at `/assistant`            |
| `[NEW]`    | [`web/assistant.html`](../../web/assistant.html)                                           | KGS Assistant web UI page                                                     |
| `[NEW]`    | [`web/assets/chat-common.js`](../../web/assets/chat-common.js)                             | Shared markdown, tool-card, and stream parsing helpers                        |
| `[NEW]`    | [`web/assets/assistant.js`](../../web/assets/assistant.js)                                 | KGS Assistant web client (`/api/assistant/{id}` & `/api/knowledge/*`)         |
| `[NEW]`    | [`web/assets/assistant.css`](../../web/assets/assistant.css)                               | Stylesheet for `WebAssistant` UI                                              |
| `[MODIFY]` | [`src/main.ts`](../../src/main.ts)                                                         | Import `src/web.js` and export `KnowledgeAssistantAgent`, `knowledgeTools`    |
| `[MODIFY]` | [`golem.yaml`](../../golem.yaml)                                                           | Register `knowledge-tools`, `KnowledgeAssistantAgent`, `WebAssistant` (files + HTTP API), and MCP tool exposure |
| `[NEW]`    | [`test/assistant-agent.test.ts`](../../test/assistant-agent.test.ts)                       | Unit tests for `src/ai`, `golemToolToPiAgentTools`, and assistant tool schemas |

### Detailed Changes

#### Public Golem Tools (`src/tools/`)

- **`src/tools/knowledge-tools.ts`**:
  - `Tool.toolDefinition("knowledge-tools", ...)` with commands:
    - `search-knowledge` (`query`, `limit?`, `search-type?`)
    - `search-entities` (`query?`, `limit?`)
    - `get-top-entities` (`limit?`)
    - `get-entity` (`id`)
    - `get-entity-documents` (`id`)
    - `get-neighborhood` (`entity-id`, `max-depth?`, `relation-types?`, `min-confidence?`)
    - `find-paths` (`source-entity-id`, `target-entity-id`, `max-depth?`, `relation-types?`, `direction?`)
    - `get-document` (`id`)
    - `graph-rag` (`query`, `top-k?`, `max-hops?`, `min-confidence?`, `relation-types?`)
    - `ask-knowledge` (`query`, `top-k?`, `max-hops?`, `generate-answer?`)
    - `get-overview` ()
  - Implemented via `KnowledgeAccessAgent.client.newPhantom({})` and registered with `knowledgeToolDefinition.implement(..., Layer.empty)`.

#### Assistant Agent (`src/agents/assistant-agent.ts` & `src/agents/assistant-tools.ts`)

- **`src/agents/assistant-tools.ts`**:
  - `getKnowledgeAssistantPiTools(sessionId, context)` converts `knowledgeTools` via `golemToolToPiAgentTools(...)` with human-readable `formatSummary` callbacks for streaming UI feedback.
- **`src/agents/assistant-agent.ts`**:
  - `KnowledgeAssistantAgentDefinition`: durable agent at `/api/assistant/{id}` with `chat`, `chatStream`, `getHistory`, `clearHistory`.
  - `KNOWLEDGE_ASSISTANT_SYSTEM_PROMPT`: instructs the assistant to ground all answers in retrieved knowledge graph/document tool outputs, cite document titles/IDs, never fabricate entity/document IDs, and use `get_overview` when asked about knowledge base coverage.

#### Web UI (`src/web.ts` & `web/`)

- **`src/web.ts`**:
  - Registers `HttpRouter.define("WebAssistant", ...)` mounted at `/assistant` with security headers (`CSP`, `Referrer-Policy`), serving `/web/assistant.html` at `/` and `/web/assets/$1` at `/assets/*`.
- **`web/assistant.html`, `web/assets/assistant.js`, `web/assets/assistant.css`, `web/assets/chat-common.js`**:
  - Reuses `chat-common.js` and `assistant.css` from `golem-shopping-effect`.
  - Adapts `assistant.html` and `assistant.js` for KGS: session ID selector, streaming chat via `/api/assistant/{id}/chat-stream`, history load/clear via `/api/assistant/{id}/history` and `/clear-history`, KGS-specific suggestion chips/quick actions, and a sidebar displaying live Knowledge Base Overview & Top Entities from `/api/knowledge/overview` and `/api/knowledge/entities/top`.

#### Manifest (`golem.yaml`)

- Declare `knowledge-tools` under `components.golem-kgs-effect:effect-main.tools` and top-level `tools:`.
- Configure `agents.WebAssistant.files` to mount `./web/` to `/web/` (`read-only`).
- Add `KnowledgeAssistantAgent: {}` and `WebAssistant: {}` to `httpApi.deployments.local` and `httpApi.deployments.test`.
- Replace `KnowledgeAccessAgent: {}` with `tools: { knowledge-tools: { ownerComponent: golem-kgs-effect:effect-main } }` in `mcp.deployments.local` and `mcp.deployments.test` (`localhost:9007`) so `knowledge-tools` is publicly exposed via MCP.

---

## 4. Verification Plan

### Automated Checks

- **Code Formatting**:
  ```bash
  npm run format:check
  ```
- **Type Checking**:
  ```bash
  npm run typecheck
  ```
- **Linter Verification**:
  ```bash
  npm run lint
  ```
- **Golem Component Build**:
  ```bash
  npm run build
  ```
- **Automated Unit & Integration Tests**:
  ```bash
  npm test
  ```
- **End-to-End (E2E) Test Suite** (if local Docker/Golem server environment is running):
  ```bash
  ./run_e2e_test.sh
  ```

### Manual / Integration Verification

- Deploy locally and invoke `knowledge-tools` via `golem` CLI / MCP.
- Invoke `KnowledgeAssistantAgent` via `POST /api/assistant/test-session/chat` and `POST /api/assistant/test-session/chat-stream`, then verify `GET /api/assistant/test-session/history`.

---

## 5. Risks & Open Questions

- **WASM Bundle Size / Rollup Compatibility**: `@earendil-works/pi-agent-core`, `@earendil-works/pi-ai`, and `@sinclair/typebox` already build cleanly in `golem-shopping-effect` with `@golemcloud/effect-golem: 2.0.5` and `effect: 4.0.0` (identical versions to `golem-kgs-effect`), so compatibility risk is low; `npm run build` will verify bundling.
