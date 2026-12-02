import { describe, expect, it } from "vitest";
import { mcpToolInputSchema } from "./mcp-input-schema.js";

describe("mcpToolInputSchema", () => {
  it("adds type object to a schema that omits it, keeping its properties", () => {
    expect(mcpToolInputSchema({})).toEqual({ type: "object" });
    expect(mcpToolInputSchema({ properties: { a: { type: "string" } }, required: ["a"] }))
      .toEqual({ type: "object", properties: { a: { type: "string" } }, required: ["a"] });
  });
  it("replaces missing or non-object schemas with an empty object schema", () => {
    for (const bad of [null, undefined, "x", 3, [], { type: "array", items: {} }, { type: "string" }]) {
      expect(mcpToolInputSchema(bad)).toEqual({ type: "object", properties: {} });
    }
  });
  it("leaves a valid object schema untouched", () => {
    const ok = { type: "object", properties: { n: { type: "number" } }, additionalProperties: false };
    expect(mcpToolInputSchema(ok)).toBe(ok);
  });
});
