import { eq, and, inArray } from "drizzle-orm";
import type { ToolAccessReasonCode, ToolPolicyDecision } from "@paperclipai/shared";
import type { Db } from "@paperclipai/db";
import { socialPostContent } from "@paperclipai/db";
import { hashToolValue } from "./tool-content-guards.js";

/**
 * Source-level duplicate-post protection for TryPost social publishing.
 *
 * Rules (permanent fix, applied inside the tool gateway execution path):
 *  - Duplicate creation: if identical content was already created/published for
 *    the same social account, the invocation is denied at decision time, so no
 *    approval card is ever created.
 *  - Duplicate deletion: deleting a post that shares its content hash with
 *    another tracked post is auto-approved (no approval card).
 *  - Bookkeeping: successful create invocations record
 *    (companyId, socialAccountId, contentHash, remotePostId) in
 *    social_post_content.
 *
 * Limitation: content hashing covers text content only; media attachments are
 * not part of the hash.
 */

type ToolLike = { upstreamToolName?: string | null };

type AccessDecisionLike = { allowed: boolean; decision: string };

type DedupeOverride = {
  allowed: boolean;
  decision: ToolPolicyDecision;
  reasonCode: ToolAccessReasonCode;
  explanation: string;
};

function record(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function normalizeContent(content: string): string {
  return content.trim().replace(/\s+/g, " ");
}

export function computeSocialPostContentHash(accountId: string, content: string): string {
  return hashToolValue({ socialAccountId: accountId, content: normalizeContent(content) });
}

export function isTryPostCreateTool(tool: ToolLike): boolean {
  const name = tool.upstreamToolName;
  return name === "create-post-tool" || name === "create-posts-tool";
}

function isTryPostDeleteTool(tool: ToolLike): boolean {
  return tool.upstreamToolName === "delete-post-tool";
}

type CreateEntry = { socialAccountId: string; contentHash: string };

function extractCreateHashes(tool: ToolLike, params: unknown): CreateEntry[] {
  const p = record(params);
  if (!p) return [];
  const name = tool.upstreamToolName;
  const entries: CreateEntry[] = [];
  if (name === "create-post-tool") {
    const accountId = typeof p.social_account_id === "string" ? p.social_account_id : null;
    const content = typeof p.content === "string" ? p.content : null;
    if (accountId && content) {
      entries.push({ socialAccountId: accountId, contentHash: computeSocialPostContentHash(accountId, content) });
    }
    return entries;
  }
  if (name === "create-posts-tool") {
    const sharedContent = typeof p.content === "string" ? p.content : null;
    const destinations = Array.isArray(p.destinations) ? p.destinations : [];
    for (const destValue of destinations) {
      const dest = record(destValue);
      if (!dest) continue;
      const accountId = typeof dest.social_account_id === "string" ? dest.social_account_id : null;
      const content = typeof dest.content === "string" ? dest.content : sharedContent;
      if (accountId && content) {
        entries.push({ socialAccountId: accountId, contentHash: computeSocialPostContentHash(accountId, content) });
      }
    }
  }
  return entries;
}

async function lookupExistingHashes(db: Db, companyId: string, hashes: string[]): Promise<Set<string>> {
  if (hashes.length === 0) return new Set();
  const rows = await db
    .select({ contentHash: socialPostContent.contentHash })
    .from(socialPostContent)
    .where(
      and(
        eq(socialPostContent.companyId, companyId),
        inArray(socialPostContent.contentHash, hashes),
      ),
    );
  return new Set(rows.map(row => row.contentHash));
}

function pickRemotePostId(rec: Record<string, unknown> | null): string | null {
  if (!rec) return null;
  for (const key of ["id", "postId", "post_id"]) {
    if (typeof rec[key] === "string") return rec[key] as string;
  }
  const nested = record(rec.post);
  if (nested && typeof nested.id === "string") return nested.id;
  return null;
}

/** Pick the post id from a plain TryPost payload shape (`{id}` / `{post.id}` / `{posts: [...]}`). */
function pickRemotePostIdFromShape(shape: unknown, entryIndex: number): string | null {
  const rec = record(shape);
  if (!rec) return null;
  if (Array.isArray(rec.posts) && rec.posts.length > 0) {
    const entry = record(rec.posts[entryIndex]) ?? record(rec.posts[0]);
    const fromEntry = pickRemotePostId(entry);
    if (fromEntry) return fromEntry;
  }
  return pickRemotePostId(rec);
}

function tryParseJson(text: string): unknown {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "string") {
      // Double-encoded payloads: the text item holds a JSON string that is
      // itself JSON. Unwrap once more before checking for a post id.
      try {
        return JSON.parse(parsed);
      } catch {
        return parsed;
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

export function extractRemotePostId(result: unknown, entryIndex: number): string | null {
  const r = record(result);
  if (!r) return null;
  const direct = pickRemotePostIdFromShape(r, entryIndex);
  if (direct) return direct;

  // MCP content-wrapper results. normalizeMcpToolResult() returns
  //   { content: "<joined text>", data: { content: [{ type: "text", text: "<json>" }], structuredContent } }
  // so the upstream TryPost payload is only reachable after parsing the JSON
  // strings inside `data.content[]` (or `data.structuredContent`).
  const data = record(r.data);
  if (data) {
    if (Array.isArray(data.content)) {
      for (const item of data.content) {
        const itemRec = record(item);
        if (!itemRec || itemRec.type !== "text" || typeof itemRec.text !== "string") continue;
        const fromText = pickRemotePostIdFromShape(tryParseJson(itemRec.text), entryIndex);
        if (fromText) return fromText;
      }
    }
    const fromStructured = pickRemotePostIdFromShape(data.structuredContent, entryIndex);
    if (fromStructured) return fromStructured;
  }

  // Defense in depth: the top-level `content` string is the joined text items
  // and may itself parse to the post payload.
  if (typeof r.content === "string") {
    const fromContent = pickRemotePostIdFromShape(tryParseJson(r.content), entryIndex);
    if (fromContent) return fromContent;
  }
  return null;
}

export async function recordExecutedCreates(
  db: Db,
  companyId: string,
  tool: ToolLike,
  params: unknown,
  result: unknown,
): Promise<void> {
  const entries = extractCreateHashes(tool, params);
  if (entries.length === 0) return;
  await db
    .insert(socialPostContent)
    .values(
      entries.map((entry, index) => ({
        companyId,
        socialAccountId: entry.socialAccountId,
        contentHash: entry.contentHash,
        remotePostId: extractRemotePostId(result, index),
      })),
    )
    .onConflictDoNothing();
}

async function isDuplicateDeletion(db: Db, companyId: string, postId: string): Promise<boolean> {
  const [tracked] = await db
    .select({
      socialAccountId: socialPostContent.socialAccountId,
      contentHash: socialPostContent.contentHash,
    })
    .from(socialPostContent)
    .where(
      and(
        eq(socialPostContent.companyId, companyId),
        eq(socialPostContent.remotePostId, postId),
      ),
    )
    .limit(1);
  if (!tracked) return false;
  const siblings = await db
    .select({ id: socialPostContent.id })
    .from(socialPostContent)
    .where(
      and(
        eq(socialPostContent.companyId, companyId),
        eq(socialPostContent.socialAccountId, tracked.socialAccountId),
        eq(socialPostContent.contentHash, tracked.contentHash),
      ),
    )
    .limit(2);
  return siblings.length >= 2;
}

function extractDeletePostId(params: unknown): string | null {
  const p = record(params);
  if (!p) return null;
  return typeof p.post_id === "string" ? p.post_id : null;
}

export async function evaluateSocialPostDedupe(
  db: Db,
  companyId: string,
  tool: ToolLike,
  params: unknown,
  accessDecision: AccessDecisionLike,
): Promise<DedupeOverride | null> {
  try {
    if (accessDecision.decision === "deny") return null;
    if (isTryPostCreateTool(tool)) {
      const entries = extractCreateHashes(tool, params);
      if (entries.length === 0) return null;
      const existing = await lookupExistingHashes(db, companyId, entries.map(entry => entry.contentHash));
      if (existing.size >= 1) {
        return {
          allowed: false,
          decision: "deny",
          reasonCode: "deny_policy_block",
          explanation:
            "Identical content was already published or scheduled for this social account; duplicate post creation was blocked.",
        };
      }
      return null;
    }
    if (isTryPostDeleteTool(tool) && accessDecision.decision === "require_approval") {
      const postId = extractDeletePostId(params);
      if (!postId) return null;
      if (await isDuplicateDeletion(db, companyId, postId)) {
        return {
          allowed: true,
          decision: "allow",
          reasonCode: "allow_policy",
          explanation: "Duplicate social post content; deletion is auto-approved without review.",
        };
      }
    }
    return null;
  } catch {
    // Dedupe must never break the execution path; fall through to the
    // original policy decision on any internal failure.
    return null;
  }
}
