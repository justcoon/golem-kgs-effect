import { Context } from "effect";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { TSchema } from "@sinclair/typebox";
import { golemToolToPiAgentTools } from "../ai/index.js";
import { knowledgeTools } from "../tools/index.js";

export const knowledgeFormatSummary: Record<
  string,
  (result: unknown, args: Record<string, unknown>) => string
> = {
  searchKnowledge: (res, args) => {
    const data = res as { totalResults?: number; results?: unknown[] } | null;
    const count = data?.totalResults ?? data?.results?.length ?? 0;
    return `Found ${count} document chunks for '${String(args.query ?? "")}'`;
  },
  searchEntities: (res, args) => {
    const data = res as { total?: number; entities?: unknown[] } | null;
    const count = data?.total ?? data?.entities?.length ?? 0;
    const q = String(args.query ?? "").trim();
    return q
      ? `Found ${count} entities matching '${q}'`
      : `Retrieved ${count} top entities`;
  },
  getTopEntities: (res) => {
    const data = res as { total?: number; entities?: unknown[] } | null;
    const count = data?.total ?? data?.entities?.length ?? 0;
    return `Retrieved ${count} top connected entities`;
  },
  getEntity: (res, args) => {
    const entity = res as { name?: string; entityType?: string } | null;
    return entity?.name
      ? `Retrieved entity '${entity.name}' (${entity.entityType ?? "entity"})`
      : `Entity '${String(args.id ?? "")}' not found`;
  },
  getEntityDocuments: (res, args) => {
    const list = Array.isArray(res) ? res : [];
    return `Found ${list.length} documents for entity '${String(args.id ?? "")}'`;
  },
  getNeighborhood: (res, args) => {
    const data = res as { entities?: unknown[]; edges?: unknown[] } | null;
    const entities = data?.entities?.length ?? 0;
    const edges = data?.edges?.length ?? 0;
    const target = String(args["entity-id"] ?? args.entityId ?? "");
    return `Traversed neighborhood for '${target}': ${entities} entities, ${edges} edges`;
  },
  findPaths: (res) => {
    const data = res as { paths?: unknown[]; found?: boolean } | null;
    const count = data?.paths?.length ?? 0;
    return count > 0
      ? `Found ${count} relational path(s)`
      : "No connecting paths found";
  },
  getDocument: (res, args) => {
    const doc = res as { title?: string } | null;
    return doc?.title
      ? `Retrieved document '${doc.title}'`
      : `Document '${String(args.id ?? "")}' not found`;
  },
  graphRag: (res, args) => {
    const data = res as { chunks?: unknown[]; entities?: unknown[] } | null;
    const chunks = data?.chunks?.length ?? 0;
    const entities = data?.entities?.length ?? 0;
    return `GraphRAG retrieved ${chunks} chunks and ${entities} entities for '${String(args.query ?? "")}'`;
  },
  askKnowledge: (res) => {
    const data = res as { citations?: unknown[] } | null;
    const citations = data?.citations?.length ?? 0;
    return `Synthesized answer with ${citations} citation(s)`;
  },
  getOverview: (res) => {
    const data = res as {
      documents?: number;
      chunks?: number;
      entities?: number;
      relationships?: number;
    } | null;
    return data
      ? `Overview: ${data.documents ?? 0} docs, ${data.chunks ?? 0} chunks, ${data.entities ?? 0} entities, ${data.relationships ?? 0} relations`
      : "Retrieved knowledge base overview";
  },
};

export function getKnowledgeAssistantPiTools(
  sessionId: string,
  context?: Context.Context<never>,
): AgentTool<TSchema>[] {
  return golemToolToPiAgentTools(knowledgeTools, { sessionId }, context, {
    loggerNamespace: "[KnowledgeAssistant]",
    formatSummary: knowledgeFormatSummary,
  });
}
