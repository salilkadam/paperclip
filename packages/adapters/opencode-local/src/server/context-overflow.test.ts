import { describe, expect, it } from "vitest";
import { createContextOverflowLoopDetector } from "./context-overflow.js";
import { loopRound, toolUse } from "./context-overflow.fixtures.js";

describe("createContextOverflowLoopDetector", () => {
  it("trips on the production loop shape, where each round contains a finished compaction step", () => {
    const d = createContextOverflowLoopDetector(5, 1000);
    for (let i = 0; i < 4; i++) expect(d.push(loopRound())).toBe(false);
    expect(d.push(loopRound())).toBe(true);
  });

  it("resets on a tool call, so a run that recovers between overflows keeps going", () => {
    const d = createContextOverflowLoopDetector(3, 1000);
    for (let i = 0; i < 10; i++) d.push(loopRound() + loopRound() + toolUse());
    expect(d.tripped).toBe(false);
    expect(d.consecutive).toBe(0);
  });

  it("trips on the per-run cap even when tool calls keep resetting the streak", () => {
    const d = createContextOverflowLoopDetector(5, 6);
    for (let i = 0; i < 3; i++) d.push(loopRound() + loopRound() + toolUse());
    expect(d.tripped).toBe(true);
    expect(d.total).toBe(6);
  });

  it("handles records split across chunks", () => {
    const d = createContextOverflowLoopDetector(2, 1000);
    for (const ch of loopRound() + loopRound()) d.push(ch);
    expect(d.tripped).toBe(true);
  });

  it("ignores other errors and non-JSON lines", () => {
    const d = createContextOverflowLoopDetector(2, 2);
    d.push("not json\n" + JSON.stringify({ type: "error", error: { name: "APIError" } }) + "\n{broken\n");
    d.push(JSON.stringify({ type: "error", error: null }) + "\n");
    expect(d.tripped).toBe(false);
    expect(d.total).toBe(0);
  });
});
