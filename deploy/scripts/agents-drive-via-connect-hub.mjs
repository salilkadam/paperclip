#!/usr/bin/env node
/**
 * agents-drive-via-connect-hub.mjs — point every agent's Google Drive instructions at Connect Hub.
 *
 * Owner, 2026-12-02: all agent Google access goes through the Connect Hub connection. The old route
 * (Loc-Google Workspace gw_* tools, tenant "base") is disabled in Reliora and archived in Bionic, so
 * instructions that still name it send agents to a dead end, and they improvise (curl, other connectors).
 *
 * For every non-terminated agent of the two companies that has an AGENTS.md entry file, it:
 *   - removes the old marker block (bionic-org:google-drive-artifacts, written by agents-drive-awareness.mjs)
 *     and the unmarked "## Google Drive artifact publication (mandatory)" section (fix-agent-drive-access.mjs);
 *   - writes one marker-delimited "Google Drive artifact space (Connect Hub)" section, in place of the old
 *     block when there was one, otherwise at the end. Re-running replaces it in place (idempotent);
 *   - saves through the instructions-bundle API, so every change is a versioned revision (baseHash guarded).
 * Agents with no entry file are reported, never created: an empty entry file would hide the role defaults.
 *
 * Folders: Reliora uses the AI Team space in the Reliora Google account's Drive (unchanged ids); Bionic
 * uses its own AI Team space in the Bionic Google account's Drive (owner's choice 2026-12-02). Agents without a role
 * folder save to their company's "_shared" folder.
 *
 * Exit: 0 every agent's AGENTS.md carries the new section and names no old Google route; 1 error (an --apply run
 * stops at the first failed agent; agents before it stay updated, re-run to finish); 3 done, but some text still
 * names an old route, or some agent has no AGENTS.md (both printed). Only AGENTS.md is checked, not other bundle files.
 *
 * Usage: PAPERCLIP_BOARD_KEY_FILE=~/.paperclip-board-key node deploy/scripts/agents-drive-via-connect-hub.mjs [--apply]
 *        (without --apply it prints what would change and writes nothing). The key never appears on argv.
 */
import fs from "node:fs";

const API = (process.env.PAPERCLIP_API_BASE || "https://org.baisoln.com") + "/api";
const KEY_FILE = process.env.PAPERCLIP_BOARD_KEY_FILE;
const APPLY = process.argv.includes("--apply");
const BEGIN = "<!-- BEGIN bionic-org:google-drive-connect-hub -->";
const END = "<!-- END bionic-org:google-drive-connect-hub -->";
// Adapters that read a managed AGENTS.md (supportsInstructionsBundle in server/src/adapters/registry.ts). Others
// (hermes_gateway, process, http, ...) take their instructions elsewhere, e.g. adapterConfig.instructions.
const BUNDLE_ADAPTERS = new Set(["claude_local", "codex_local", "cursor", "cursor_cloud", "gemini_local", "grok_local",
  "kimi_local", "opencode_local", "paperclip_runner", "pi_local"]);
const OLD_BEGIN = "<!-- BEGIN bionic-org:google-drive-artifacts -->";
const OLD_END = "<!-- END bionic-org:google-drive-artifacts -->";
// Text that names a retired Google route. Anything left after the rewrite is reported, not guessed at.
const OLD_ROUTE = /\bgw_[a-z_]+|Loc-Google|gworkspace|Google Workspace MCP|tenant_id:\s*"base"|salil-bionicaisolutions|GOOGLEDRIVE_|GMAIL_[A-Z]|googleapis\.com|google-drive-artifacts|Google Drive artifact publication/;

const COMPANIES = {
  "62d63984-df6c-49be-981c-1273f68a451c": {
    name: "Reliora",
    root: "1MmJAx3Rkag90KSSlFISiVvkuWwvO38dK",
    shared: "1X3mLZ0IP1pJDJtMm5WZwoAzBb_qoh5dz",
    folders: {
      CEO: "1XGRgQDdZZOeDwVU9omlg6bNE5eEaZFeC",
      COO: "1-UGS4ohfHND3mi1LBIX4eJUln6mxw2ey",
      CMO: "10Ncj5HLJW0NdX0asahftmL1yPmO0W0P3",
      CIO: "1AZI8sLSO5hjx9B9D2HEfEfYysRg4kdCo",
      CLO: "1APCrCwB98knSn7GYjUXpURlhuVRISmZb",
      "Project Manager": "1RPveSfN6e8zCmnJwNBk5o3G9JVooAimM",
      "Sr. Engineer": "16QRpoyGqlaVFTosGBRfoiBg0dkMzY0Y5",
    },
  },
  "370325c2-a341-47fe-9ae2-bce9b5dd446f": {
    name: "Bionic",
    root: "1vBnrjeB9EMhKY3UJUz2jP8ImqxeB5fbG",
    shared: "1X9zUrghDbJ419I2JG9vLmhWuyqdMaCwM",
    folders: {
      CEO: "1Jx02RsH9AtFdyUNwcXKoOuoeW3t47hyx",
      CMO: "1bEufMzu17Y0UlD7mNrhbj7qwea0lhOwA",
      CIO: "1VXRL4j2FXLiVOZSit9fu_rUn8M4jipKw",
      COO: "1Fj3XUiISm1FgXgVXV3yuNd4evdyEGCmX",
      CLO: "1s_2r0xbsVDsuWzklZ_OVYXl5pzMkUAlM",
      WebEngineer: "12LuxWo8BEqszJWUsIn78-tMZAePtIl4Z",
      "Content Marketer": "1Rd5vPOFlrb9rTyZyc2FXT45bIDdeMEMT",
      "Legal Counsel": "1mC1dybOLrnkGipAPZhnIrFxcu0q_XzHy",
    },
  },
};

export function section(co, role) {
  const own = co.folders[role];
  const where = own
    ? `- **Your folder (you own its contents):** "${role}" → folder_id \`${own}\``
    : `- **You have no role folder.** Save to "_shared" (\`${co.shared}\`) and start every file name with "${role} - ".`;
  const folder = own ?? co.shared;
  return [
    BEGIN,
    "## Google Drive artifact space (Connect Hub)",
    "",
    "Final documents (reports, plans, memos, legal docs, marketing copy, templates, company material) are",
    `saved to the ${co.name} Google Drive space "AI Team" through the **Connect Hub** connection. Connect Hub`,
    "is the only route to Google (Drive, Docs, Sheets, Gmail, Calendar). Never use `gw_*` tools, a",
    '"Loc-Google Workspace" or "Google Drive" connection, Composio Google tools, or curl/HTTP calls to Google',
    "or to any Google gateway. If a Connect Hub call fails, say so on the issue and stop; do not try another route.",
    "",
    where,
    `- **Cross-role space:** "_shared" → folder_id \`${co.shared}\`.`,
    `- Never save at the AI Team root (\`${co.root}\`), in another role's folder, or outside AI Team.`,
    "",
    "In your tool list the Connect Hub router tools carry a long prefix and use hyphens, for example",
    "`paperclip_assigned_mcp_app-gallery-connecthub-<id>_hub-execute` (`hub_execute`), `..._hub-read` (`hub_read`),",
    "`..._hub-get-tool-schema`, `..._hub-list-connections`. Call those tools directly; never reach Connect Hub with curl.",
    "",
    'Call the router tools with `{"tool": "<app>.<action>", "arguments": {...}}`:',
    "",
    "| Router tool | `tool` | `arguments` |",
    "|---|---|---|",
    `| \`hub_execute\` | \`google-drive.drive_create_file_from_text\` | \`file_name\` ("YYYY-MM-DD-<slug>.md"), \`text\` (the markdown), \`content_type\` ("plain/text"), \`parent_folder_id\` ("${folder}") |`,
    "| `hub_execute` | `google-drive.drive_create_folder` | `folder_name`, `parent_folder_id` (inside your own folder only) |",
    `| \`hub_read\` | \`google-drive.drive_list_files\` | \`folder_id\` (e.g. "${folder}") |`,
    "| `hub_read` | `google-drive.read-file` | `fileId` |",
    "",
    "- Unsure of an argument? Call `hub_get_tool_schema` with the `tool` name first.",
    "- Sharing a file, making it public and deleting are not yours: they go to the board (ask first).",
    "- If your folder has an `OWNER.md`, it is the ownership record; never delete or overwrite it.",
    "- Work in progress stays on the Paperclip issue; only final artifacts go to Drive. In the final issue",
    "  comment, link the saved file (its Drive link from the result, or its file id).",
    END,
  ].join("\n");
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const BLOCK_RE = new RegExp(`\\n*(?:${esc(OLD_BEGIN)}[\\s\\S]*?${esc(OLD_END)}|${esc(BEGIN)}[\\s\\S]*?${esc(END)})`, "g");

export function rewrite(content, block) {
  // The unmarked legacy section (written by fix-agent-drive-access.mjs as heading + one paragraph + bullets) runs to the
  // next heading of level 1-3, an HTML comment, a code fence, or the end. Anything it does not cover is left and,
  // if it names an old route, reported by OLD_ROUTE.
  let next = content.replace(/\n*## Google Drive artifact publication \(mandatory\)[\s\S]*?(?=\n#{1,3} |\n\s*<!--|\n\s*```|(?![\s\S]))/g, "");
  // The first old or new block is replaced in place; any further copies are dropped.
  let placed = false;
  next = next.replace(BLOCK_RE, () => (placed ? "" : ((placed = true), "\n\n" + block)));
  return placed ? next : next.trimEnd() + "\n\n" + block + "\n";
}

async function api(method, path, body) {
  const key = fs.readFileSync(KEY_FILE, "utf8").trim();
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* reported below */ }
  return { status: res.status, json, text };
}

async function main() {
  if (!KEY_FILE || !fs.existsSync(KEY_FILE)) throw new Error("set PAPERCLIP_BOARD_KEY_FILE to a 0600 file holding a board key");
  let residual = 0;
  let skipped = 0;
  for (const [cid, co] of Object.entries(COMPANIES)) {
    const r = await api("GET", `/companies/${cid}/agents`);
    if (r.status !== 200) throw new Error(`${co.name}: list agents -> ${r.status} ${r.text.slice(0, 200)}`);
    const agents = (Array.isArray(r.json) ? r.json : r.json.agents).filter((a) => a.status !== "terminated");
    for (const a of agents) {
      const tag = `${co.name} ${a.name} (${a.id.slice(0, 8)})`;
      if (!BUNDLE_ADAPTERS.has(a.adapterType)) { console.log(`${tag}: ${a.adapterType} has no AGENTS.md bundle; check its own instructions by hand`); continue; }
      const f = await api("GET", `/agents/${a.id}/instructions-bundle/file?path=AGENTS.md`);
      if (f.status === 404) { skipped++; console.log(`${tag}: no AGENTS.md entry file, skipped (needs instructions first)`); continue; }
      if (f.status !== 200) throw new Error(`${tag}: read AGENTS.md -> ${f.status} ${f.text.slice(0, 200)}`);
      const content = f.json.content ?? "";
      const block = section(co, a.name);
      const next = rewrite(content, block);
      const left = next.replace(block, "").split("\n").filter((l) => OLD_ROUTE.test(l));
      if (next === content) {
        console.log(`${tag}: unchanged`);
      } else if (!APPLY) {
        console.log(`${tag}: would update (${content.length} -> ${next.length} chars)`);
        // Show every line that would disappear outside the old Drive blocks, so a person can check nothing else goes.
        const kept = new Set(next.split("\n"));
        for (const l of content.replace(BLOCK_RE, "").split("\n")) if (l.trim() && !kept.has(l)) console.log(`${tag}:   - ${l}`);
      } else {
        const u = await api("PUT", `/agents/${a.id}/instructions-bundle/file`, { path: "AGENTS.md", content: next, baseHash: f.json.contentHash });
        if (u.status !== 200) throw new Error(`${tag}: write AGENTS.md -> ${u.status} ${u.text.slice(0, 200)}`);
        const back = await api("GET", `/agents/${a.id}/instructions-bundle/file?path=AGENTS.md`);
        if (back.status !== 200 || back.json.content !== next) throw new Error(`${tag}: read-back does not match what was written`);
        console.log(`${tag}: updated (${content.length} -> ${next.length} chars, revision ${back.json.revision?.id ?? "?"})`);
      }
      for (const l of left) { residual++; console.log(`${tag}: STILL NAMES AN OLD ROUTE: ${l.trim().slice(0, 200)}`); }
    }
  }
  if (residual) console.log(`${residual} line(s) still name an old Google route; edit them by hand`);
  if (skipped) console.log(`${skipped} agent(s) have no AGENTS.md and got no Drive section`);
  if (residual || skipped) process.exit(3);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error("ERR:", e.message); process.exit(1); });
}
