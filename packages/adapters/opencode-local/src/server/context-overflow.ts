/**
 * OpenCode answers a context-window overflow by compacting and retrying the
 * same step. When compaction cannot shrink the prompt enough, it retries
 * forever: one production run logged 777 ContextOverflowError records over
 * five hours and never ended. This detector counts overflow errors since the
 * last step that actually finished, so the adapter can stop such a run and
 * report it instead of letting it spin.
 */
export const OPENCODE_CONTEXT_OVERFLOW_LOOP_ERROR_CODE = "opencode_context_overflow_loop";
export const DEFAULT_CONTEXT_OVERFLOW_LOOP_LIMIT = 5;

export function createContextOverflowLoopDetector(limit = DEFAULT_CONTEXT_OVERFLOW_LOOP_LIMIT) {
  let buffer = "";
  let consecutive = 0;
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
      if (consecutive >= limit) tripped = true;
      return;
    }
    // A finished step or a tool call means the model made progress.
    if (rec.type === "step_finish" || rec.type === "tool_use") consecutive = 0;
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
  };
}
