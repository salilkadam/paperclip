// Generate the company skill "tool-directory" (SKILL.md) from the live tool catalog: how to use
// search_tools / run_tool, and the exact tool names of every on-demand connection with its tag.
// Usage: node generate-skill.mjs <companyId> <out SKILL.md> <connection name>...
// Needs kubectl access to the bionicorg database. Add a PURPOSE line for any new connection.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const [co, outFile, ...onDemand] = process.argv.slice(2);
const PURPOSE = {
  "Loc-OpenProject": "Project tracking in OpenProject: projects, work packages, relations, attachments, time.",
  "ALL-READ-APP": "Read GitHub repositories, issues, pull requests, commits and releases (read app).",
  "GitHub - read": "Read GitHub repositories, issues, pull requests, commits and releases.",
  "GitHub": "GitHub repositories, issues and pull requests.",
  "Loc-Redis": "The company's Redis key-value store.",
  "Loc-Postgres": "SQL queries on the company's Postgres database.",
  "Loc-AI": "Extra LLM chat, speech-to-text and text-to-speech models.",
  "Loc-API Gateway": "Voice and audio (text-to-speech, voices, prosody) and LLM calls through the API gateway.",
  "Loc-Langfuse": "LLM tracing and scores in Langfuse.",
  "Loc-Figma": "Read and edit Figma designs (nodes, layout, fills).",
  "Loc-MeiliSearch": "Full-text search indexes (create, add documents, search).",
  "Loc-MinIO": "Object storage: buckets, upload and download files.",
  "Loc-FFmpeg": "Video and audio editing: trim, merge, resize, convert, subtitles, frames.",
  "Loc-Gen3D": "Generate 3D models and product shots.",
  "Loc-DocFiles": "Document filing queue (docfiler): review, approve, reclassify.",
  "Loc-PDF": "Generate PDF files.",
  "Loc-Leffa": "Virtual clothing try-on and pose transfer on images.",
  "Loc-Calculator": "Exact arithmetic.",
  "Apify": "Read public social media data (LinkedIn, X, Instagram, TikTok, Facebook, Threads, YouTube) through scraper actors.",
  "TryPost": "Social post scheduling: posts, queue, ideas, analytics, accounts.",
  "SocialX TryPost": "Social post scheduling: posts, queue, ideas, analytics, accounts.",
  "Ghost blog": "The company blog in Ghost: posts, pages, tags, images.",
  "Loc-ComfyUI": "Image generation workflows in ComfyUI and their assets.",
  "Loc-GenImage": "Generate, edit, upscale images and remove backgrounds.",
  "Jira for the organization": "Jira issues and projects.",
};
const q = (sql) => execFileSync("kubectl", ["-n", "pg", "exec", "pg-ceph-7", "-c", "postgres", "--", "psql", "-d", "bionicorg", "-t", "-A", "-F", "\t", "-c", sql], { encoding: "utf8", timeout: 60000 });
const rows = q(`select c.name, e.tool_name, left(c.id::text,8) from tool_catalog_entries e join tool_connections c on c.id=e.connection_id where c.company_id='${co}' and c.status='active' and c.enabled and c.transport='mcp_remote' order by 1,2`)
  .trim().split("\n").map((l) => l.split("\t"));
const by = {}, cid = {}; for (const [c, t, id] of rows) { (by[c] ??= []).push(t); cid[c] = id; }
const missing = onDemand.filter((c) => !by[c]); if (missing.length) throw new Error("unknown connections: " + missing.join(", "));
const nopurpose = onDemand.filter((c) => !PURPOSE[c]); if (nopurpose.length) throw new Error("no purpose text: " + nopurpose.join(", "));
let md = `---
name: tool-directory
description: Directory of the tools that are NOT in your tool list until you load them. Read this whenever you need a capability (OpenProject, GitHub reading, Redis, Postgres, Figma, MinIO, FFmpeg, PDF, image or 3D generation, social media reading or scheduling, the blog, and more) and you cannot see a matching tool, or when a skill names a tool you do not have.
---

# Tool directory

Many tools are **loaded on demand** to keep your context small. They are not in
your tool list. Two tools give you access to them; in your tool list their names
end in \`search_tools\` and \`run_tool\`.

## How to use a tool from this directory

1. Find the exact tool name in the lists below (or the name a skill gives you).
2. Call \`search_tools\` with \`{"query": "<that exact tool name>"}\`. It returns the
   tool's gateway \`name\` and its \`parametersSchema\`. If several connections have a
   tool with that name, pick the result whose \`name\` contains the tag in the
   connection's heading below.
3. Call \`run_tool\` with \`{"tool": "<gateway name from step 2>", "arguments": {...}}\`.
   The arguments must match the \`parametersSchema\`.

Rules:
- Search for **one exact tool name** at a time. The search is a plain text match
  (no keywords, no "and"): \`create linkedin post\` finds nothing, \`create-post-tool\` works.
- Every result includes its full schema, and it stays in your context for the
  rest of the run. Do not search broadly (an empty query or a connection name
  returns many schemas).
- \`run_tool\` applies the same permissions and approvals as calling the tool
  directly. A refusal means you may not do that; do not retry another way.
- If a tool named here is already in your tool list, call it directly.
- This directory lists every connection in the company. Your access may be narrower: if
  \`search_tools\` finds nothing for an exact name, that tool is not installed for you.
  Say so in your reply (or ask your manager) instead of working around it.
- Google (Drive, Gmail, Calendar, Docs, Sheets) is never here: use the Connect Hub
  tools, as your instructions say. Email goes only through the approved email route.

## Connections loaded on demand
`;
for (const c of onDemand) {
  const tools = by[c];
  md += `\n### ${c} (tool names contain \`${cid[c]}\`)\n${PURPOSE[c]}\n\n${tools.map((t) => "`" + t + "`").join(", ")}\n`;
}
fs.writeFileSync(outFile, md);
console.log(outFile, md.length, "bytes,", onDemand.length, "connections,", onDemand.reduce((n, c) => n + by[c].length, 0), "tools");
