/**
 * MCP clients (the TypeScript SDK used by OpenCode, Claude, Codex) validate every tools/list entry and reject the
 * WHOLE list when one tool's inputSchema is not an object schema with `type: "object"`. Upstream catalogs do publish
 * `{}` (e.g. Loc-API Gateway, 2026-12-02), which silently dropped an agent's entire gateway, Connect Hub included.
 * Normalise here so one malformed upstream tool can never hide the others.
 */
export function mcpToolInputSchema(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return { type: "object", properties: {} };
  const record = schema as Record<string, unknown>;
  if (record.type === undefined) return { ...record, type: "object" };
  if (record.type !== "object") return { type: "object", properties: {} };
  return record;
}
