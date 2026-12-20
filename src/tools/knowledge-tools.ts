import { Effect, Layer, Schema } from "effect";
import { Tool } from "@golemcloud/effect-golem";
import { KnowledgeAccessAgent } from "../agents/access-agent.js";
import {
  AnswerResponseSchema,
  DocumentResultSchema,
  DocumentSummarySchema,
  EdgeResultSchema,
  EntityResultSchema,
  EntitySearchResponseSchema,
  GraphPathSchema,
  GraphRAGContextBundleSchema,
  KnowledgeBaseOverviewSchema,
  SearchResponseSchema,
} from "../agents/types.js";

// Tool-compatible schemas avoiding Schema.optional (which maps to option<option<_>> in WIT)
const ToolNeighborhoodResponseSchema = Schema.Struct({
  entities: Schema.Array(EntityResultSchema),
  edges: Schema.Array(EdgeResultSchema),
});

const ToolPathFindingResultSchema = Schema.Struct({
  paths: Schema.Array(GraphPathSchema),
  entities: Schema.Array(EntityResultSchema),
  shortestPathLength: Schema.NullOr(Schema.Number),
});

const getAccessClient = Effect.gen(function* () {
  return yield* KnowledgeAccessAgent.client.newPhantom({}).pipe(Effect.orDie);
});

type AccessClient = Effect.Success<typeof getAccessClient>;

const withAccessClient = <A, R>(
  fn: (
    client: AccessClient,
  ) => Effect.Effect<{ readonly value: A }, unknown, R>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const client = yield* getAccessClient;
      const res = yield* fn(client).pipe(Effect.orDie);
      return res.value;
    }),
  );

export const knowledgeToolHandlers = {
  searchKnowledge: (input: {
    query: string;
    limit?: number | null;
    "search-type"?: "hybrid" | "vector" | "keyword" | null;
    searchType?: "hybrid" | "vector" | "keyword" | null;
  }) =>
    withAccessClient((client) =>
      client.search({
        query: input.query,
        limit: input.limit ?? undefined,
        searchType: input["search-type"] ?? input.searchType ?? undefined,
      }),
    ),

  searchEntities: (input: { query?: string | null; limit?: number | null }) =>
    withAccessClient((client) =>
      client.searchEntities({
        query: input.query ?? undefined,
        limit: input.limit ?? undefined,
      }),
    ),

  getTopEntities: (input: { limit?: number | null }) =>
    withAccessClient((client) =>
      client.getTopEntities({
        limit: input.limit ?? undefined,
      }),
    ),

  getEntity: (input: { id: string }) =>
    withAccessClient((client) => client.getEntity({ id: input.id })),

  getEntityDocuments: (input: { id: string }) =>
    withAccessClient((client) => client.getEntityDocuments({ id: input.id })),

  getNeighborhood: (input: {
    "entity-id"?: string;
    entityId?: string;
    "max-depth"?: number | null;
    maxDepth?: number | null;
    "relation-types"?: readonly string[] | null;
    relationTypes?: readonly string[] | null;
    "min-confidence"?: number | null;
    minConfidence?: number | null;
  }) =>
    withAccessClient((client) =>
      client.getNeighborhood({
        entityId: input["entity-id"] ?? input.entityId ?? "",
        maxDepth: input["max-depth"] ?? input.maxDepth ?? undefined,
        relationTypes:
          input["relation-types"] ?? input.relationTypes ?? undefined,
        minConfidence:
          input["min-confidence"] ?? input.minConfidence ?? undefined,
      }),
    ).pipe(
      Effect.map((res) => ({
        entities: res.entities ?? [],
        edges: res.edges,
      })),
    ),

  findPaths: (input: {
    "source-entity-id"?: string;
    sourceEntityId?: string;
    "target-entity-id"?: string;
    targetEntityId?: string;
    "max-depth"?: number | null;
    maxDepth?: number | null;
    "relation-types"?: readonly string[] | null;
    relationTypes?: readonly string[] | null;
    direction?: "OUTBOUND" | "INBOUND" | "BOTH" | null;
  }) =>
    withAccessClient((client) =>
      client.findPaths({
        sourceEntityId: input["source-entity-id"] ?? input.sourceEntityId ?? "",
        targetEntityId: input["target-entity-id"] ?? input.targetEntityId ?? "",
        maxDepth: input["max-depth"] ?? input.maxDepth ?? undefined,
        relationTypes:
          input["relation-types"] ?? input.relationTypes ?? undefined,
        direction: input.direction ?? undefined,
      }),
    ).pipe(
      Effect.map((res) => ({
        paths: res.paths,
        entities: res.entities ?? [],
        shortestPathLength: res.shortestPathLength,
      })),
    ),

  getDocument: (input: { id: string }) =>
    withAccessClient((client) => client.getDocument({ id: input.id })),

  graphRag: (input: {
    query: string;
    "top-k"?: number | null;
    topK?: number | null;
    "max-hops"?: number | null;
    maxHops?: number | null;
    "min-confidence"?: number | null;
    minConfidence?: number | null;
    "relation-types"?: readonly string[] | null;
    relationTypes?: readonly string[] | null;
  }) =>
    withAccessClient((client) =>
      client.graphRag({
        query: input.query,
        topK: input["top-k"] ?? input.topK ?? undefined,
        maxHops: input["max-hops"] ?? input.maxHops ?? undefined,
        minConfidence:
          input["min-confidence"] ?? input.minConfidence ?? undefined,
        relationTypes:
          input["relation-types"] ?? input.relationTypes ?? undefined,
      }),
    ),

  askKnowledge: (input: {
    query: string;
    "top-k"?: number | null;
    topK?: number | null;
    "max-hops"?: number | null;
    maxHops?: number | null;
    "generate-answer"?: boolean | null;
    generateAnswer?: boolean | null;
  }) =>
    withAccessClient((client) =>
      client.ask({
        query: input.query,
        topK: input["top-k"] ?? input.topK ?? undefined,
        maxHops: input["max-hops"] ?? input.maxHops ?? undefined,
        generateAnswer:
          input["generate-answer"] ?? input.generateAnswer ?? undefined,
      }),
    ),

  getOverview: () => withAccessClient((client) => client.getOverview({})),
};

export const knowledgeToolDefinition = Tool.toolDefinition("knowledge-tools", {
  doc: "Knowledge graph search, entity exploration, document retrieval, and GraphRAG tools",
})
  .command("search-knowledge", (cmd) =>
    cmd.body((b) =>
      b
        .option("query", Schema.String, {
          doc: "Natural language or keyword search query",
          required: true,
        })
        .option("limit", Schema.Number, {
          doc: "Maximum number of matching chunks to return (default: 10)",
        })
        .option(
          "search-type",
          Schema.Literals(["hybrid", "vector", "keyword"]),
          {
            doc: "Search strategy: hybrid, vector, or keyword (default: hybrid)",
          },
        )
        .returns(SearchResponseSchema, {
          doc: "Matching document chunks and relevance scores",
        }),
    ),
  )
  .command("search-entities", (cmd) =>
    cmd.body((b) =>
      b
        .option("query", Schema.String, {
          doc: "Entity name, alias, or keyword (omit to return top connected hub entities)",
        })
        .option("limit", Schema.Number, {
          doc: "Maximum number of entities to return (default: 10)",
        })
        .returns(EntitySearchResponseSchema, {
          doc: "Matching knowledge graph entities",
        }),
    ),
  )
  .command("get-top-entities", (cmd) =>
    cmd.body((b) =>
      b
        .option("limit", Schema.Number, {
          doc: "Maximum number of top connected hub entities to return (default: 10)",
        })
        .returns(EntitySearchResponseSchema, {
          doc: "Top connected hub entities sorted by degree",
        }),
    ),
  )
  .command("get-entity", (cmd) =>
    cmd.body((b) =>
      b
        .option("id", Schema.String, {
          doc: "Exact entity ID",
          required: true,
        })
        .returns(Schema.NullOr(EntityResultSchema), {
          doc: "Entity details or null if not found",
        }),
    ),
  )
  .command("get-entity-documents", (cmd) =>
    cmd.body((b) =>
      b
        .option("id", Schema.String, {
          doc: "Entity ID",
          required: true,
        })
        .returns(Schema.Array(DocumentSummarySchema), {
          doc: "Summary list of documents mentioning the entity",
        }),
    ),
  )
  .command("get-neighborhood", (cmd) =>
    cmd.body((b) =>
      b
        .option("entity-id", Schema.String, {
          doc: "Target entity ID, name, or alias",
          required: true,
        })
        .option("max-depth", Schema.Number, {
          doc: "Maximum traversal depth in hops (default: 2)",
        })
        .option("relation-types", Schema.Array(Schema.String), {
          doc: "Optional list of relationship types to include",
        })
        .option("min-confidence", Schema.Number, {
          doc: "Minimum relationship confidence threshold (0-1)",
        })
        .returns(ToolNeighborhoodResponseSchema, {
          doc: "Connected entities and relationship edges in the neighborhood",
        }),
    ),
  )
  .command("find-paths", (cmd) =>
    cmd.body((b) =>
      b
        .option("source-entity-id", Schema.String, {
          doc: "Source entity ID, name, or alias",
          required: true,
        })
        .option("target-entity-id", Schema.String, {
          doc: "Target entity ID, name, or alias",
          required: true,
        })
        .option("max-depth", Schema.Number, {
          doc: "Maximum path length in hops (default: 3)",
        })
        .option("relation-types", Schema.Array(Schema.String), {
          doc: "Optional list of relationship types to traverse",
        })
        .option("direction", Schema.Literals(["OUTBOUND", "INBOUND", "BOTH"]), {
          doc: "Traversal direction: OUTBOUND, INBOUND, or BOTH",
        })
        .returns(ToolPathFindingResultSchema, {
          doc: "Multi-hop relational paths between the two entities",
        }),
    ),
  )
  .command("get-document", (cmd) =>
    cmd.body((b) =>
      b
        .option("id", Schema.String, {
          doc: "Document ID",
          required: true,
        })
        .returns(Schema.NullOr(DocumentResultSchema), {
          doc: "Full document content and metadata, or null if not found",
        }),
    ),
  )
  .command("graph-rag", (cmd) =>
    cmd.body((b) =>
      b
        .option("query", Schema.String, {
          doc: "Question or topic for GraphRAG retrieval",
          required: true,
        })
        .option("top-k", Schema.Number, {
          doc: "Number of top chunks/entities to retrieve",
        })
        .option("max-hops", Schema.Number, {
          doc: "Maximum graph expansion hops",
        })
        .option("min-confidence", Schema.Number, {
          doc: "Minimum confidence threshold for graph edges",
        })
        .option("relation-types", Schema.Array(Schema.String), {
          doc: "Optional relationship types filter",
        })
        .returns(GraphRAGContextBundleSchema, {
          doc: "Structured GraphRAG context bundle (chunks, entities, relations, formatted prompt)",
        }),
    ),
  )
  .command("ask-knowledge", (cmd) =>
    cmd.body((b) =>
      b
        .option("query", Schema.String, {
          doc: "Natural language question to answer using GraphRAG and citations",
          required: true,
        })
        .option("top-k", Schema.Number, {
          doc: "Number of top context items to retrieve",
        })
        .option("max-hops", Schema.Number, {
          doc: "Maximum graph expansion hops",
        })
        .option("generate-answer", Schema.Boolean, {
          doc: "Whether to synthesize a natural language answer",
        })
        .returns(AnswerResponseSchema, {
          doc: "Synthesized answer with source citations and context metadata",
        }),
    ),
  )
  .command("get-overview", (cmd) =>
    cmd.body((b) =>
      b.returns(KnowledgeBaseOverviewSchema, {
        doc: "Knowledge base statistics (document, chunk, entity, and relationship counts)",
      }),
    ),
  );

// Register provider implementation with Golem runtime
knowledgeToolDefinition.implement(knowledgeToolHandlers, Layer.empty);

export const knowledgeTools = Object.assign(knowledgeToolDefinition, {
  handlers: knowledgeToolHandlers,
});
