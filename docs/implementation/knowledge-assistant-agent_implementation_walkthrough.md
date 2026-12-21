# Feature Implementation Walkthrough: Knowledge Assistant Agent, Public KGS Tools & WebAssistant

- **Feature ID / Slug**: `knowledge-assistant-agent`
- **Date**: 2026-12-20
- **Status**: Ready for Review

---

## 1. Executive Summary

Implemented the **`KnowledgeAssistantAgent`**, **`knowledge-tools`** public Golem Tools, and **`WebAssistant`** web UI for `golem-kgs-effect`, reusing and adapting the Pi Agent runtime (`src/ai/`) and `WebAssistant` pattern from `golem-shopping-effect`.

- **`src/ai/`**: Reused the Pi Agent conversational loop, provider resolution (`setupModelsAndProvider`), error formatting, and Golem Tool adapter (`golemToolToPiAgentTools`), adapted to read `AppAgentConfig.llm` (`api_base`, `model`, `apiKey`).
- **`src/tools/knowledge-tools.ts`**: Exposed 11 Knowledge Graph commands (`search-knowledge`, `search-entities`, `get-top-entities`, `get-entity`, `get-entity-documents`, `get-neighborhood`, `find-paths`, `get-document`, `graph-rag`, `ask-knowledge`, `get-overview`) as public Golem Tools delegating to `KnowledgeAccessAgent`, and exposed `knowledge-tools` on MCP (`localhost:9007`).
- **`src/agents/assistant-agent.ts` & `src/agents/assistant-tools.ts`**: Implemented durable, snapshotted `KnowledgeAssistantAgent` (`/api/assistant/{id}`) with `chat`, `chatStream`, `getHistory`, and `clearHistory`.
- **`src/web.ts` & `web/`**: Added `WebAssistant` (`HttpRouter` mounted at `/assistant`) serving a KGS-tailored chat UI with Durable Streams SSE support and live Knowledge Base Overview & Top Entities sidebar.

---

## 2. Changes Implemented

### File Modifications

| Action     | File Path                                                                                  | Summary of Changes                                                                 |
| :--------- | :----------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------- |
| `[MODIFY]` | [`package.json`](../../package.json)                                                       | Added `@earendil-works/pi-agent-core`, `@earendil-works/pi-ai`, `@sinclair/typebox` |
| `[NEW]`    | [`src/utils/ai-helpers.ts`](../../src/utils/ai-helpers.ts)                                 | Added `getCurrentDatetimeIso`, `safeJsonStringify`, `schemaToJsonSchema`           |
| `[NEW]`    | [`src/ai/ai-schema.ts`](../../src/ai/ai-schema.ts)                                         | Defined `ChatMessage`, `ChatChunk`, `ChatRequest`, `ChatResponse`, `LlmConfigLike` |
| `[NEW]`    | [`src/ai/error-formatter.ts`](../../src/ai/error-formatter.ts)                             | Ported HTTP/LLM error mapping, `fixMojibake`, `formatUnknownError`                 |
| `[NEW]`    | [`src/ai/models-provider.ts`](../../src/ai/models-provider.ts)                             | Ported `setupModelsAndProvider` (OpenRouter, Google, OpenAI-compatible fallback)   |
| `[NEW]`    | [`src/ai/tool-generator.ts`](../../src/ai/tool-generator.ts)                               | Ported `createAssistantTool`, `createToolFromAgentMethod`, `createToolsFromAgent`  |
| `[NEW]`    | [`src/ai/pi-tools.ts`](../../src/ai/pi-tools.ts)                                           | Ported `toPiAgentTool`, `createPiAgentTools`, `golemToolToPiAgentTools`            |
| `[NEW]`    | [`src/ai/agent-loop.ts`](../../src/ai/agent-loop.ts)                                       | Ported Pi Agent loop & adapted `resolveLlmConfig` for `AppAgentConfig.llm`         |
| `[NEW]`    | [`src/ai/index.ts`](../../src/ai/index.ts)                                                 | Barrel exports for `src/ai`                                                        |
| `[NEW]`    | [`src/tools/knowledge-tools.ts`](../../src/tools/knowledge-tools.ts)                       | Implemented public `knowledge-tools` Golem `ToolDefinition`                        |
| `[NEW]`    | [`src/tools/index.ts`](../../src/tools/index.ts)                                           | Exported `knowledgeTools` and linked `Tool.client`                                 |
| `[NEW]`    | [`src/agents/assistant-tools.ts`](../../src/agents/assistant-tools.ts)                     | Adapted `knowledgeTools` to Pi `AgentTool[]` with `knowledgeFormatSummary`         |
| `[NEW]`    | [`src/agents/assistant-agent.ts`](../../src/agents/assistant-agent.ts)                     | Implemented durable `KnowledgeAssistantAgent` (`/api/assistant/{id}`)              |
| `[MODIFY]` | [`src/agents/index.ts`](../../src/agents/index.ts)                                         | Exported `KnowledgeAssistantAgent`                                                 |
| `[NEW]`    | [`src/web.ts`](../../src/web.ts)                                                           | Defined `WebAssistant` `HttpRouter` mounted at `/assistant`                        |
| `[NEW]`    | [`web/assistant.html`](../../web/assistant.html)                                           | KGS Assistant web UI page                                                          |
| `[NEW]`    | [`web/assets/assistant.js`](../../web/assets/assistant.js)                                 | KGS Assistant web client (`/api/assistant/{id}` & `/api/knowledge/*`)              |
| `[NEW]`    | [`web/assets/assistant.css`](../../web/assets/assistant.css)                               | Copied stylesheet from `golem-shopping-effect`                                     |
| `[NEW]`    | [`web/assets/chat-common.js`](../../web/assets/chat-common.js)                             | Copied shared markdown/stream/tool-card helpers from `golem-shopping-effect`       |
| `[MODIFY]` | [`src/main.ts`](../../src/main.ts)                                                         | Imported `src/web.js`, `assistant-agent.js`, `tools/index.js`, and exported new symbols |
| `[MODIFY]` | [`golem.yaml`](../../golem.yaml)                                                           | Registered `knowledge-tools`, `KnowledgeAssistantAgent`, `WebAssistant`, and MCP `knowledge-tools` |
| `[MODIFY]` | [`test/http-gateway.test.ts`](../../test/http-gateway.test.ts)                             | Updated `golem.yaml` assertions for `KnowledgeAssistantAgent`, `WebAssistant`, and MCP `knowledge-tools` |
| `[NEW]`    | [`test/assistant-agent.test.ts`](../../test/assistant-agent.test.ts)                       | Added unit tests for Pi tool conversion, history reconstruction, streaming fallback, provider setup, and error formatting |

---

## 3. Verification & Validation Results

### 3.1 Code Formatting

Command executed:

```bash
npm run format:check
```

**Result**:

```text
All matched files use Prettier code style!
```

### 3.2 Type Checking

Command executed:

```bash
npm run typecheck
```

**Result**:

```text
Command exited with code 0 (zero TypeScript compiler errors).
```

### 3.3 Linter Verification

Command executed:

```bash
npm run lint
```

**Result**:

```text
✖ 6 problems (0 errors, 6 warnings)
```

(Zero ESLint errors.)

### 3.4 Golem Build

Command executed:

```bash
npm run build
```

**Result**:

```text
Done! Input: 24396.6 KB, Output: 95558.8 KB
  Adding metadata to golem-kgs-effect:effect-main

Finished building [OK]
```

### 3.5 Automated Unit & Integration Test Suite Execution

Command executed:

```bash
npm test
```

**Result**:

```text
ℹ tests 149
ℹ suites 50
ℹ pass 149
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

### 3.6 Containerized End-to-End (E2E) Test Suite Execution

Not executed in this session (requires running Docker/Golem E2E stack).

---

## 4. How to Run & Verify

1. Deploy locally (ensure `.env` has `LLM_API_KEY`, `LLM_MODEL`, `LLM_API_BASE` and database/embedding vars configured):
   ```bash
   ./deploy.sh
   ```
2. Open the **`WebAssistant`** UI in a browser:
   - `http://localhost:9006/assistant`
3. Or invoke **`KnowledgeAssistantAgent`** over HTTP:
   ```bash
   curl -X POST http://localhost:9006/api/assistant/my-session/chat \
     -H "Content-Type: application/json" \
     -d '{"message": "Give me an overview of the knowledge base."}'
   ```
4. Connect an MCP client to `http://localhost:9007` to use the public **`knowledge-tools`** directly.

---

## 5. Sign-off / Next Steps

- Awaiting user approval of the implementation and walkthrough.
