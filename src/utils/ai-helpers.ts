import { DateTime, Effect, Schema } from "effect";

export const getCurrentDatetimeIso: Effect.Effect<string> = DateTime.now.pipe(
  Effect.map(DateTime.formatIso),
);

/**
 * Safely stringifies objects containing BigInt values by converting BigInt to string.
 */
export function safeJsonStringify(
  data: unknown,
  space?: string | number,
): string {
  return JSON.stringify(
    data,
    (_key, value) => (typeof value === "bigint" ? value.toString() : value),
    space,
  );
}

/**
 * Converts an Effect Schema into standard JSON Schema format for function-calling LLMs.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function schemaToJsonSchema(
  schema: Schema.Schema<any>,
): Record<string, unknown> {
  const std = Schema.toStandardJSONSchemaV1(schema);
  const doc = std["~standard"].jsonSchema.input({
    target: "draft-07",
  }) as Record<string, unknown>;
  if (doc && doc.type === "object") {
    return doc;
  }
  // For empty structs (Schema.Struct({})), Standard Schema emits `{ not: { type: 'null' } }`,
  // but OpenAI/Gemini tool calling APIs strictly require `{ type: 'object', properties: {} }`.
  return {
    type: "object",
    properties: {},
  };
}
