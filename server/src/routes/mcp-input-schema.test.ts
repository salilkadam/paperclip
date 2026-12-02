import { describe, expect, it } from "vitest";
import { ToolSchema } from "@modelcontextprotocol/sdk/types.js";
import { mcpToolInputSchema } from "./mcp-input-schema.js";

const acceptedByClients = (inputSchema: unknown) => ToolSchema.safeParse({ name: "t", inputSchema }).success;

describe("mcpToolInputSchema", () => {
  const broken: unknown[] = [
    {}, null, undefined, "x", 3, [], { type: "array", items: {} }, { type: "string" },
    { type: "object", properties: null }, { type: "object", properties: [] },
    { type: "object", properties: { a: true, b: null, c: false, d: { type: "string" } } },
    { type: "object", required: "id" }, { type: "object", required: [1, "a"] },
    { properties: { a: true }, required: "a" },
  ];
  it("every repaired schema is accepted by the MCP SDK's Tool schema", () => {
    for (const s of broken) {
      if (s && typeof s === "object" && !Array.isArray(s)) expect(acceptedByClients(s)).toBe(false);
      expect(acceptedByClients(mcpToolInputSchema(s))).toBe(true);
    }
  });
  it("keeps what it can: properties, valid required entries, other keywords", () => {
    expect(mcpToolInputSchema({ properties: { a: { type: "string" } }, required: ["a"] }))
      .toEqual({ type: "object", properties: { a: { type: "string" } }, required: ["a"] });
    expect(mcpToolInputSchema({ type: "object", properties: { a: true, b: false }, required: [1, "a"] }))
      .toEqual({ type: "object", properties: { a: {}, b: { not: {} } }, required: ["a"] });
  });
  it("leaves a valid object schema untouched and reports repairs", () => {
    const ok = { type: "object", properties: { n: { type: "number" } }, additionalProperties: false };
    const reasons: string[] = [];
    expect(mcpToolInputSchema(ok, (r) => reasons.push(r))).toBe(ok);
    expect(reasons).toEqual([]);
    mcpToolInputSchema({}, (r) => reasons.push(r));
    expect(reasons).toEqual(["missing type"]);
  });
});
