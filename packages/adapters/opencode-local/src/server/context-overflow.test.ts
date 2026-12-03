import { describe, expect, it } from "vitest";
import { createContextOverflowLoopDetector } from "./context-overflow.js";

const overflow = JSON.stringify({ type: "error", error: { name: "ContextOverflowError", data: { message: "maximum context length" } } }) + "\n";
const stepStart = JSON.stringify({ type: "step_start", part: {} }) + "\n";
const text = JSON.stringify({ type: "text", part: { text: "summary" } }) + "\n";
const stepFinish = JSON.stringify({ type: "step_finish", part: {} }) + "\n";
const toolUse = JSON.stringify({ type: "tool_use", part: {} }) + "\n";

describe("createContextOverflowLoopDetector", () => {
  it("trips after the limit of overflow errors with only step_start/text between them (the production loop shape)", () => {
    const d = createContextOverflowLoopDetector(3);
    expect(d.push(stepStart + text + overflow)).toBe(false);
    expect(d.push(stepStart + text + overflow)).toBe(false);
    expect(d.push(stepStart + text + overflow)).toBe(true);
    expect(d.tripped).toBe(true);
  });

  it("resets on a finished step or a tool call", () => {
    const d = createContextOverflowLoopDetector(3);
    d.push(overflow + overflow + stepFinish + overflow + overflow + toolUse + overflow + overflow);
    expect(d.tripped).toBe(false);
    expect(d.consecutive).toBe(2);
  });

  it("handles records split across chunks", () => {
    const d = createContextOverflowLoopDetector(2);
    const two = overflow + overflow;
    for (const ch of two) d.push(ch);
    expect(d.tripped).toBe(true);
  });

  it("ignores other errors and non-JSON lines", () => {
    const d = createContextOverflowLoopDetector(2);
    d.push("not json\n" + JSON.stringify({ type: "error", error: { name: "APIError" } }) + "\n" + "{broken\n");
    d.push(JSON.stringify({ type: "error", error: null }) + "\n");
    expect(d.tripped).toBe(false);
    expect(d.consecutive).toBe(0);
  });
});
