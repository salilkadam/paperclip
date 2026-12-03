// Record shapes captured from a production OpenCode 1.19.6 run stuck in the
// overflow loop (ids and text replaced; structure, types and order verbatim).
const sid = "ses_fixture";
const part = (extra: Record<string, unknown>) => ({ id: "prt_fixture", messageID: "msg_fixture", sessionID: sid, ...extra });
export const loopRound = (): string =>
  [
    { type: "step_start", timestamp: 1, sessionID: sid, part: part({ type: "step-start" }) },
    { type: "text", timestamp: 2, sessionID: sid, part: part({ type: "text", text: "Summary of the conversation so far.", time: { start: 1, end: 2 } }) },
    { type: "step_finish", timestamp: 2, sessionID: sid, part: part({ reason: "stop", type: "step-finish", tokens: { total: 2007, input: 1366, output: 641, reasoning: 0, cache: { write: 0, read: 0 } }, cost: 0 }) },
    { type: "text", timestamp: 2, sessionID: sid, part: part({ type: "text", metadata: { compaction_continue: true }, synthetic: true, text: "Continue if you have next steps.", time: { start: 2, end: 2 } }) },
    { type: "error", timestamp: 3, sessionID: sid, error: { name: "ContextOverflowError", data: { message: "[400]: This model's maximum context length is 204800 tokens.", responseBody: "{}" } } },
  ].map((r) => JSON.stringify(r) + "\n").join("");
export const toolUse = (): string =>
  JSON.stringify({ type: "tool_use", timestamp: 4, sessionID: sid, part: part({ type: "tool", tool: "bash", state: { status: "completed" } }) }) + "\n";
