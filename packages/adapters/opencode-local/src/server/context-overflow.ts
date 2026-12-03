/**
 * OpenCode answers a context-window overflow by compacting the conversation and
 * continuing. When the part of the prompt that compaction cannot shrink (system
 * prompt, instructions, tool schemas) is itself over the limit, every
 * continuation overflows again and the run never ends. One production run
 * logged 875 rounds of: step_start, text, step_finish (the compaction summary),
 * a synthetic "continue" text, then ContextOverflowError — with no tool call in
 * five hours.
 *
 * A finished step is therefore NOT progress (the compaction step finishes
 * every round). Only a tool call is. The detector trips after `limit`
 * overflow errors with no tool call between them, or after `cap` overflow
 * errors in the whole run, whichever comes first.
 */
export const OPENCODE_CONTEXT_OVERFLOW_LOOP_ERROR_CODE = "opencode_context_overflow_loop";
export const DEFAULT_CONTEXT_OVERFLOW_LOOP_LIMIT = 5;
export const DEFAULT_CONTEXT_OVERFLOW_RUN_CAP = 20;

export function createContextOverflowLoopDetector(
  limit = DEFAULT_CONTEXT_OVERFLOW_LOOP_LIMIT,
  cap = DEFAULT_CONTEXT_OVERFLOW_RUN_CAP,
) {
  let buffer = "";
  let consecutive = 0;
  let total = 0;
  let tripped = false;
  const consumeLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) return;
    let record: unknown;
    try {
      record = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!record || typeof record !== "object") return;
    const rec = record as { type?: unknown; error?: { name?: unknown } | null };
    if (rec.type === "error" && rec.error && typeof rec.error === "object" && rec.error.name === "ContextOverflowError") {
      consecutive += 1;
      total += 1;
      if (consecutive >= limit || total >= cap) tripped = true;
      return;
    }
    // A tool call is the only reliable sign the model is making progress.
    if (rec.type === "tool_use") consecutive = 0;
  };
  return {
    /** Feed a stdout chunk; returns true once the loop limit is reached. */
    push(chunk: string): boolean {
      buffer += chunk;
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        consumeLine(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
      // A single unterminated record cannot grow without bound.
      if (buffer.length > 1_000_000) buffer = "";
      return tripped;
    },
    get tripped() {
      return tripped;
    },
    get consecutive() {
      return consecutive;
    },
    get total() {
      return total;
    },
  };
}
