import { describe, expect, it } from "vitest";
import {
  computeSocialPostContentHash,
  evaluateSocialPostDedupe,
  extractRemotePostId,
  isTryPostCreateTool,
  recordExecutedCreates,
} from "./social-dedup.js";

const COMPANY_ID = "62d63984-df6c-49be-981c-1273f68a451c";
const ACCOUNT_ID = "01a17fee-d5dd-71d8-bbd6-bae39d71f338";

const CREATE_TOOL = { upstreamToolName: "create-post-tool" };
const CREATE_MANY_TOOL = { upstreamToolName: "create-posts-tool" };
const DELETE_TOOL = { upstreamToolName: "delete-post-tool" };
const OTHER_TOOL = { upstreamToolName: "list-posts-tool" };

const ALLOW_DECISION = { allowed: true, decision: "require_approval" };
const DENY_DECISION = { allowed: false, decision: "deny" };

/**
 * Minimal fake for the drizzle `Db` surface used by social-dedup:
 *  - `select().from().where()` plus optional `.limit(n)` are awaitable.
 *  - `insert().values().onConflictDoNothing()` is awaitable.
 * The select stage records the shape of the query (which columns were
 * selected, whether a limit was attached) so row data can be stage-tagged
 * and we can assert which lookup ran.
 */
type SelectStage = "tracked" | "siblings" | "existing" | "other";

function fakeSelectRows(
  rows: Record<string, unknown[]>,
  opts: { onQuery?: (stage: SelectStage) => void } = {},
) {
  let stage: SelectStage = "other";
  const makeBuilder = (s: SelectStage, rowsFor: () => unknown[]) => {
    const builder: Record<string, unknown> = {
      from: () => builder,
      where: () => builder,
      limit: () => builder,
      then: (resolve: (v: unknown[]) => unknown, reject?: (e: unknown) => unknown) => {
        opts.onQuery?.(stage);
        try {
          return Promise.resolve(rowsFor()).then(resolve, reject);
        } catch (err) {
          if (reject) return Promise.reject(err).then(resolve, reject);
          throw err;
        }
      },
    };
    return builder;
  };
  return {
    select: (shape: unknown) => {
      const keys = Object.keys(shape as Record<string, unknown>);
      if (keys.includes("socialAccountId")) {
        stage = "tracked";
        return makeBuilder("tracked", () => rows.tracked ?? []);
      }
      if (keys.includes("id")) {
        stage = "siblings";
        return makeBuilder("siblings", () => rows.siblings ?? []);
      }
      if (keys.includes("contentHash")) {
        stage = "existing";
        return makeBuilder("existing", () => rows.existing ?? []);
      }
      stage = "other";
      return makeBuilder("other", () => []);
    },
  };
}

function fakeDb(opts: {
  rows?: Record<string, unknown[]>;
  onQuery?: (stage: SelectStage) => void;
  throwOn?: SelectStage;
  insertSpy?: (values: unknown) => void;
}) {
  const { rows = {}, onQuery, throwOn, insertSpy } = opts;
  const select = fakeSelectRows(rows, {
    onQuery: (stage) => {
      onQuery?.(stage);
      if (throwOn === stage) throw new Error("simulated db failure");
    },
  });
  const db: Record<string, unknown> = {
    select: select.select,
    insert: () => {
      const builder: Record<string, unknown> = {
        values: (vals: unknown) => {
          insertSpy?.(vals);
          return builder;
        },
      };
      builder.onConflictDoNothing = () => Promise.resolve();
      return builder;
    },
  };
  return db as never;
}

function createParams(content: string, accountId = ACCOUNT_ID) {
  return { social_account_id: accountId, content };
}

describe("computeSocialPostContentHash", () => {
  it("normalizes whitespace and trims", () => {
    const a = computeSocialPostContentHash(ACCOUNT_ID, "  hello   world \n");
    const b = computeSocialPostContentHash(ACCOUNT_ID, "hello world");
    expect(a).toBe(b);
  });
  it("differs across accounts and content", () => {
    const base = computeSocialPostContentHash(ACCOUNT_ID, "hello world");
    expect(computeSocialPostContentHash("other-account", "hello world")).not.toBe(base);
    expect(computeSocialPostContentHash(ACCOUNT_ID, "hello worlds")).not.toBe(base);
  });
});

describe("isTryPostCreateTool", () => {
  it("matches create tools only", () => {
    expect(isTryPostCreateTool(CREATE_TOOL)).toBe(true);
    expect(isTryPostCreateTool(CREATE_MANY_TOOL)).toBe(true);
    expect(isTryPostCreateTool(DELETE_TOOL)).toBe(false);
    expect(isTryPostCreateTool(OTHER_TOOL)).toBe(false);
    expect(isTryPostCreateTool({})).toBe(false);
  });
});

describe("evaluateSocialPostDedupe: creation", () => {
  const CONTENT = "Unique launch announcement for Reliora Paperclip.";
  const HASH = computeSocialPostContentHash(ACCOUNT_ID, CONTENT);

  it("denies duplicate content for the same account", async () => {
    const decision = await evaluateSocialPostDedupe(
      fakeDb({ rows: { existing: [{ contentHash: HASH }] } }),
      COMPANY_ID,
      CREATE_TOOL,
      createParams(CONTENT),
      ALLOW_DECISION,
    );
    expect(decision).not.toBeNull();
    expect(decision!.allowed).toBe(false);
    expect(decision!.decision).toBe("deny");
    expect(decision!.reasonCode).toBe("deny_policy_block");
  });

  it("allows first-time content (no override)", async () => {
    const decision = await evaluateSocialPostDedupe(
      fakeDb({ rows: { existing: [] } }),
      COMPANY_ID,
      CREATE_TOOL,
      createParams(CONTENT),
      ALLOW_DECISION,
    );
    expect(decision).toBeNull();
  });

  it("is whitespace-insensitive end to end", async () => {
    const decision = await evaluateSocialPostDedupe(
      fakeDb({ rows: { existing: [{ contentHash: HASH }] } }),
      COMPANY_ID,
      CREATE_TOOL,
      createParams(`\n\n ${CONTENT.replace(" ", "   ")}  \n`),
      ALLOW_DECISION,
    );
    expect(decision!.decision).toBe("deny");
  });

  it("skips dedupe when policy already denied the invocation", async () => {
    let queried = false;
    const decision = await evaluateSocialPostDedupe(
      fakeDb({ rows: { existing: [{ contentHash: HASH }] }, onQuery: () => (queried = true) }),
      COMPANY_ID,
      CREATE_TOOL,
      createParams(CONTENT),
      DENY_DECISION,
    );
    expect(decision).toBeNull();
    expect(queried).toBe(false);
  });

  it("ignores create-posts-tool payloads without destinations", async () => {
    const decision = await evaluateSocialPostDedupe(
      fakeDb({}),
      COMPANY_ID,
      CREATE_MANY_TOOL,
      { destinations: [] },
      ALLOW_DECISION,
    );
    expect(decision).toBeNull();
  });

  it("dedupes per destination in create-posts-tool", async () => {
    const shared = "Shared announcement content.";
    const hash = computeSocialPostContentHash("dest-account-2", shared);
    const decision = await evaluateSocialPostDedupe(
      fakeDb({ rows: { existing: [{ contentHash: hash }] } }),
      COMPANY_ID,
      CREATE_MANY_TOOL,
      {
        content: shared,
        destinations: [
          { social_account_id: "dest-account-1" },
          { social_account_id: "dest-account-2" },
        ],
      },
      ALLOW_DECISION,
    );
    expect(decision!.decision).toBe("deny");
  });
});

describe("evaluateSocialPostDedupe: deletion", () => {
  const POST_ID = "01a24231-84e7-706b-b409-6816ac1d0a34";
  const deleteParams = { post_id: POST_ID };

  it("auto-allows deleting a tracked duplicate (>=2 siblings)", async () => {
    const decision = await evaluateSocialPostDedupe(
      fakeDb({
        rows: {
          tracked: [{ socialAccountId: ACCOUNT_ID, contentHash: "hash-a" }],
          siblings: [{ id: "row-1" }, { id: "row-2" }],
        },
      }),
      COMPANY_ID,
      DELETE_TOOL,
      deleteParams,
      ALLOW_DECISION,
    );
    expect(decision).not.toBeNull();
    expect(decision!.allowed).toBe(true);
    expect(decision!.decision).toBe("allow");
    expect(decision!.reasonCode).toBe("allow_policy");
  });

  it("leaves single-copy deletions to the normal approval flow", async () => {
    const decision = await evaluateSocialPostDedupe(
      fakeDb({
        rows: {
          tracked: [{ socialAccountId: ACCOUNT_ID, contentHash: "hash-a" }],
          siblings: [{ id: "row-1" }],
        },
      }),
      COMPANY_ID,
      DELETE_TOOL,
      deleteParams,
      ALLOW_DECISION,
    );
    expect(decision).toBeNull();
  });

  it("leaves untracked post deletions to the normal approval flow", async () => {
    const decision = await evaluateSocialPostDedupe(
      fakeDb({ rows: { tracked: [], siblings: [] } }),
      COMPANY_ID,
      DELETE_TOOL,
      deleteParams,
      ALLOW_DECISION,
    );
    expect(decision).toBeNull();
  });

  it("does not run dedupe lookups when deletion needs no approval", async () => {
    let queried = false;
    const decision = await evaluateSocialPostDedupe(
      fakeDb({ onQuery: () => (queried = true) }),
      COMPANY_ID,
      DELETE_TOOL,
      deleteParams,
      { allowed: true, decision: "allow" },
    );
    expect(decision).toBeNull();
    expect(queried).toBe(false);
  });

  it("returns null when post_id is missing", async () => {
    let queried = false;
    const decision = await evaluateSocialPostDedupe(
      fakeDb({ onQuery: () => (queried = true) }),
      COMPANY_ID,
      DELETE_TOOL,
      {},
      ALLOW_DECISION,
    );
    expect(decision).toBeNull();
    expect(queried).toBe(false);
  });
});

describe("evaluateSocialPostDedupe: guards", () => {
  it("returns null for non-social tools", async () => {
    let queried = false;
    const decision = await evaluateSocialPostDedupe(
      fakeDb({ onQuery: () => (queried = true) }),
      COMPANY_ID,
      OTHER_TOOL,
      { post_id: "whatever" },
      ALLOW_DECISION,
    );
    expect(decision).toBeNull();
    expect(queried).toBe(false);
  });

  it("swallows internal db failures", async () => {
    const decision = await evaluateSocialPostDedupe(
      fakeDb({ throwOn: "existing" }),
      COMPANY_ID,
      CREATE_TOOL,
      createParams("some content"),
      ALLOW_DECISION,
    );
    expect(decision).toBeNull();
  });

  it("swallows failures on the deletion path", async () => {
    const decision = await evaluateSocialPostDedupe(
      fakeDb({ throwOn: "tracked" }),
      COMPANY_ID,
      DELETE_TOOL,
      { post_id: "post-1" },
      ALLOW_DECISION,
    );
    expect(decision).toBeNull();
  });
});

describe("extractRemotePostId", () => {
  const P = "01a24231-84e7-706b-b409-6816ac1d0a34";

  it("reads plain shapes", () => {
    expect(extractRemotePostId({ id: P }, 0)).toBe(P);
    expect(extractRemotePostId({ postId: P }, 0)).toBe(P);
    expect(extractRemotePostId({ post_id: P }, 0)).toBe(P);
    expect(extractRemotePostId({ post: { id: P } }, 0)).toBe(P);
  });

  it("selects the destination entry from posts[]", () => {
    const result = { posts: [{ id: "p-one" }, { id: "p-two" }] };
    expect(extractRemotePostId(result, 0)).toBe("p-one");
    expect(extractRemotePostId(result, 1)).toBe("p-two");
    expect(extractRemotePostId(result, 5)).toBe("p-one");
  });

  it("unwraps the MCP content-wrapper shape", () => {
    const payload = JSON.stringify({ id: P, state: "draft" });
    const result = {
      content: payload,
      data: {
        content: [{ type: "text", text: payload }],
        structuredContent: { id: P },
        isError: false,
      },
    };
    expect(extractRemotePostId(result, 0)).toBe(P);
  });

  it("unwraps MCP shape reachable only via structuredContent", () => {
    const result = {
      content: "Post created",
      data: { content: [{ type: "text", text: "Post created" }], structuredContent: { post: { id: P } } },
    };
    expect(extractRemotePostId(result, 0)).toBe(P);
  });

  it("unwraps double-encoded MCP text items", () => {
    const double = JSON.stringify(JSON.stringify({ id: P }));
    const result = { data: { content: [{ type: "text", text: double }] } };
    expect(extractRemotePostId(result, 0)).toBe(P);
  });

  it("falls back to the top-level content string", () => {
    const result = { content: JSON.stringify({ posts: [{ id: "p-a" }, { id: "p-b" }] }) };
    expect(extractRemotePostId(result, 1)).toBe("p-b");
  });

  it("returns null when no id exists anywhere", () => {
    expect(extractRemotePostId({ content: "done", data: { content: [{ type: "text", text: "done" }] } }, 0)).toBeNull();
    expect(extractRemotePostId(null, 0)).toBeNull();
    expect(extractRemotePostId("not an object", 0)).toBeNull();
    expect(extractRemotePostId([], 0)).toBeNull();
  });
});

describe("recordExecutedCreates", () => {
  it("stores remotePostId extracted from the MCP wrapper result", async () => {
    const P = "01a24231-84e7-706b-b409-6816ac1d0a34";
    const content = "Bookkeeping verification content.";
    let inserted: unknown = null;
    await recordExecutedCreates(
      fakeDb({ insertSpy: (values) => (inserted = values) }),
      COMPANY_ID,
      CREATE_TOOL,
      createParams(content),
      { content: JSON.stringify({ id: P }), data: { content: [{ type: "text", text: JSON.stringify({ id: P }) }] } },
    );
    expect(inserted).toMatchObject([
      {
        companyId: COMPANY_ID,
        socialAccountId: ACCOUNT_ID,
        contentHash: computeSocialPostContentHash(ACCOUNT_ID, content),
        remotePostId: P,
      },
    ]);
  });

  it("maps posts[] entries to their destination rows", async () => {
    let inserted: unknown = null;
    await recordExecutedCreates(
      fakeDb({ insertSpy: (values) => (inserted = values) }),
      COMPANY_ID,
      CREATE_MANY_TOOL,
      {
        content: "shared",
        destinations: [
          { social_account_id: "acc-a", content: "content a" },
          { social_account_id: "acc-b", content: "content b" },
        ],
      },
      { posts: [{ id: "p-a" }, { id: "p-b" }] },
    );
    const values = inserted as Array<Record<string, unknown>>;
    expect(values).toHaveLength(2);
    expect(values[0]).toMatchObject({ socialAccountId: "acc-a", remotePostId: "p-a" });
    expect(values[1]).toMatchObject({ socialAccountId: "acc-b", remotePostId: "p-b" });
  });

  it("is a no-op for non-create tools or empty payloads", async () => {
    let called = false;
    const db = fakeDb({ insertSpy: () => (called = true) });
    await recordExecutedCreates(db, COMPANY_ID, DELETE_TOOL, createParams("x"), { id: "p" });
    await recordExecutedCreates(db, COMPANY_ID, CREATE_TOOL, {}, { id: "p" });
    expect(called).toBe(false);
  });
});
