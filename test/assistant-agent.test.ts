import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Effect, Schema, Stream } from "effect";
import {
  buildInitialAgentMessages,
  executeAgentChatTurnStream,
  fixMojibake,
  golemToolToPiAgentTools,
  mapLlmErrorToUserMessage,
  setupModelsAndProvider,
  type ChatChunk,
  type ChatMessage,
  type ChatTurnResult,
  type GolemToolDefinition,
} from "../src/ai/index.js";

const mockKnowledgeToolDef = {
  model: {
    name: "knowledge-tools",
    children: {
      "search-knowledge": {
        doc: "Search ingested documents using hybrid, vector, or keyword search",
        body: {
          fields: {
            query: Schema.String,
            limit: Schema.Number,
            "search-type": Schema.Literals(["hybrid", "vector", "keyword"]),
          },
          args: [
            { name: "query", options: { required: true } },
            { name: "limit", options: { required: false } },
            { name: "search-type", options: { required: false } },
          ],
        },
      },
      "get-overview": {
        doc: "Knowledge base statistics",
        body: {
          fields: {},
          args: [],
        },
      },
    },
  },
} as unknown as GolemToolDefinition;

describe("KnowledgeAssistantAgent & AI Runtime", () => {
  it("converts GolemToolDefinition commands into Pi AgentTools with valid JSON schemas", () => {
    const tools = golemToolToPiAgentTools(
      mockKnowledgeToolDef,
      "session-1",
      undefined,
      {
        loggerNamespace: "[TestAssistant]",
      },
    );

    const names = tools.map((t) => t.name);
    assert.deepEqual(names, ["search_knowledge", "get_overview"]);

    const overviewTool = tools.find((t) => t.name === "get_overview");
    assert.ok(overviewTool);
    assert.equal((overviewTool.parameters as { type?: string }).type, "object");

    const searchTool = tools.find((t) => t.name === "search_knowledge");
    assert.ok(searchTool);
    const searchParams = searchTool.parameters as {
      type?: string;
      properties?: Record<string, unknown>;
      required?: string[];
    };
    assert.equal(searchParams.type, "object");
    assert.ok(searchParams.properties?.query);
    assert.ok(searchParams.required?.includes("query"));
  });

  it("executes a converted Pi tool via client and applies formatSummary", async () => {
    const mockClient = {
      searchKnowledge: (input: { query: string; limit?: number }) =>
        Effect.succeed({
          results: [
            {
              chunkId: "c1",
              documentId: "d1",
              content: "Golem is durable",
              score: 0.9,
            },
          ],
          totalResults: 1,
          query: input.query,
        }),
    };

    const tools = golemToolToPiAgentTools(
      mockKnowledgeToolDef,
      "session-1",
      undefined,
      {
        client: mockClient,
        formatSummary: {
          searchKnowledge: (res, args) => {
            const data = res as { totalResults?: number };
            return `Found ${data.totalResults ?? 0} document chunks for '${String(args.query ?? "")}'`;
          },
        },
      },
    );

    const searchTool = tools.find((t) => t.name === "search_knowledge");
    assert.ok(searchTool);

    const res = await searchTool.execute("call-1", {
      query: "Golem",
      limit: 5,
    });
    assert.equal(res.isError, undefined);
    assert.equal(res.details?.summary, "Found 1 document chunks for 'Golem'");
    assert.ok(
      res.content[0]?.type === "text" &&
        res.content[0].text.includes("Golem is durable"),
    );
  });

  it("reconstructs Pi AgentMessage[] history with tool calls", () => {
    const history: ChatMessage[] = [
      {
        role: "user",
        content: "What is in the knowledge base?",
        timestamp: "2026-12-20T19:00:00Z",
        type: "ok",
      },
      {
        role: "assistant",
        content: "There are 5 documents and 20 entities.",
        toolCalls: [
          {
            id: "tc-1",
            toolName: "get_overview",
            arguments: "{}",
            result: '{"documents":5,"entities":20}',
          },
        ],
        timestamp: "2026-12-20T19:00:02Z",
        type: "ok",
      },
    ];

    const msgs = buildInitialAgentMessages(history, {
      api: "google-generative-ai",
      provider: "google",
      id: "gemini-3.1-flash-lite",
    });

    assert.equal(msgs.length, 4);
    assert.equal(msgs[0]?.role, "user");
    assert.equal(msgs[1]?.role, "assistant");
    assert.equal(msgs[2]?.role, "toolResult");
    assert.equal(msgs[3]?.role, "assistant");
  });

  it("handles missing API key gracefully in executeAgentChatTurnStream", async () => {
    let completed: ChatTurnResult | undefined;

    const stream = executeAgentChatTurnStream({
      systemPrompt: "You are a test assistant.",
      tools: [],
      apiKey: "",
      model: "gemini-2.5-flash",
      history: [],
      userMessage: "Hello",
      missingApiKeyMessage: "Missing key test message",
      onTurnComplete: (res) =>
        Effect.sync(() => {
          completed = res;
        }),
    });

    const chunks = await Effect.runPromise(
      Effect.scoped(Stream.runCollect(stream)).pipe(
        Effect.map((c) => Array.from(c) as ChatChunk[]),
      ),
    );

    assert.equal(chunks[0]?._tag, "error");
    assert.equal(chunks[1]?._tag, "done");
    assert.equal(completed?.type, "error");
    assert.equal(completed?.reply, "Missing key test message");
  });

  it("resolves dynamic OpenAI-compatible provider for custom apiUrl", () => {
    const { resolvedModel } = setupModelsAndProvider({
      apiKey: "test-key",
      model: "qwen2.5:14b",
      apiUrl: "http://localhost:11434/v1",
    });

    assert.equal(resolvedModel.id, "qwen2.5:14b");
    assert.equal(resolvedModel.api, "openai-completions");
    assert.equal(resolvedModel.baseUrl, "http://localhost:11434/v1");
  });

  it("formats LLM errors and cleans mojibake", () => {
    assert.match(
      mapLlmErrorToUserMessage("429 Too Many Requests"),
      /rate limits/i,
    );
    assert.match(
      mapLlmErrorToUserMessage("401 Unauthorized"),
      /authentication failed/i,
    );
    assert.equal(
      fixMojibake("Golemâ€™s â€œdurableâ€\x9d engine"),
      'Golem\'s "durable" engine',
    );
  });
});
