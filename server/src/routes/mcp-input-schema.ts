import { ToolSchema } from "@modelcontextprotocol/sdk/types.js";

const EMPTY = (): Record<string, unknown> => ({ type: "object", properties: {} });
const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * MCP clients (the TypeScript SDK inside OpenCode, Claude Code, Codex) validate every tools/list entry and reject the
 * WHOLE list when one tool's inputSchema does not match the SDK's Tool schema (type "object", object-valued
 * properties, string[] required). Upstream catalogs do publish `{}` (Loc-API Gateway, 2026-12-02), which silently
 * dropped an agent's entire gateway, Connect Hub included. Repair what can be repaired per tool, verify the result
 * with the SDK's own ToolSchema, and fall back to an empty object schema so one bad tool can never hide the others.
 */
export function mcpToolInputSchema(
  schema: unknown,
  onRepair?: (reason: string) => void,
): Record<string, unknown> {
  if (!isPlainObject(schema)) { onRepair?.("not an object"); return EMPTY(); }
  let out: Record<string, unknown> = schema;
  if (out.type === undefined) { out = { ...out, type: "object" }; onRepair?.("missing type"); }
  else if (out.type !== "object") { onRepair?.(`type ${JSON.stringify(out.type)}`); return EMPTY(); }
  if ("properties" in out) {
    if (!isPlainObject(out.properties)) {
      const { properties: _drop, ...rest } = out; out = rest; onRepair?.("properties not an object");
    } else if (Object.values(out.properties).some((v) => !v || typeof v !== "object")) {
      // JSON Schema allows boolean subschemas; the MCP SDK does not. true/null -> {} (any), false -> {not: {}}.
      out = { ...out, properties: Object.fromEntries(Object.entries(out.properties).map(([k, v]) =>
        [k, v && typeof v === "object" ? v : v === false ? { not: {} } : {}])) };
      onRepair?.("non-object property schema");
    }
  }
  if ("required" in out && !(Array.isArray(out.required) && out.required.every((r) => typeof r === "string"))) {
    const req = Array.isArray(out.required) ? out.required.filter((r): r is string => typeof r === "string") : [];
    const { required: _drop, ...rest } = out; out = req.length ? { ...rest, required: req } : rest;
    onRepair?.("required not a string array");
  }
  if (!ToolSchema.safeParse({ name: "probe", inputSchema: out }).success) { onRepair?.("rejected by MCP ToolSchema"); return EMPTY(); }
  return out;
}
