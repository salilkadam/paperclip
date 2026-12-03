// Turn Paperclip's per-connection on-demand tool loading on or off (config.onDemandTools).
// On-demand connections are hidden from the agent's tool list; agents reach them through the
// gateway's search_tools / run_tool virtual tools, with the target tool's own policy and approvals.
// PATCH /tool-connections/:id REPLACES config and transportConfig, so this sends both, unchanged
// except for the flag, and then diffs the stored row (config, transport, credentials, status).
// Usage: PAPERCLIP_BOARD_KEY_FILE=... node set-on-demand.mjs on|off|check <connection-id-prefix>...
// Needs kubectl access to the bionicorg database (reads the row before and after).
// Note: a UI edit or reconnect of a connection may rewrite config and drop the flag; re-run "check".
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const KEY_FILE = process.env.PAPERCLIP_BOARD_KEY_FILE;
if (!KEY_FILE || !fs.existsSync(KEY_FILE)) throw new Error("set PAPERCLIP_BOARD_KEY_FILE to a 0600 file holding a board key");
const key = fs.readFileSync(KEY_FILE, "utf8").trim();
const H = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
const API = "https://org.baisoln.com/api";
const enable = process.argv[2] === "on" ? true : process.argv[2] === "off" ? false : null;
const ids = process.argv.slice(3);
const db = (id) => JSON.parse(execFileSync("kubectl", ["-n", "pg", "exec", "pg-ceph-7", "-c", "postgres", "--", "psql", "-d", "bionicorg", "-t", "-A", "-c",
  `select json_build_object('config', config, 'transport', transport_config, 'creds', credential_secret_refs, 'refs', credential_refs, 'enabled', enabled, 'status', status)::text from tool_connections where id::text like '${id}%'`], { encoding: "utf8", timeout: 30000 }).trim());
const strip = (o) => { const c = { ...o }; delete c.onDemandTools; return JSON.stringify(c); };
for (const id of ids) {
  const before = db(id);
  const fullId = execFileSync("kubectl", ["-n", "pg", "exec", "pg-ceph-7", "-c", "postgres", "--", "psql", "-d", "bionicorg", "-t", "-A", "-c", `select id from tool_connections where id::text like '${id}%'`], { encoding: "utf8" }).trim();
  const g = await (await fetch(`${API}/tool-connections/${fullId}`, { headers: H })).json();
  const c = g.connection ?? g;
  const apiSame = JSON.stringify(c.config) === JSON.stringify(before.config) && JSON.stringify(c.transportConfig) === JSON.stringify(before.transport);
  console.log(c.name, "api config == db:", apiSame, "current onDemand:", JSON.stringify(before.config.onDemandTools ?? null));
  if (enable === null || !apiSame) continue;
  // The server keeps the setting when a config omits it, so "off" must send an explicit null.
  const config = { ...before.config, onDemandTools: enable ? { enabled: true } : null };
  const r = await fetch(`${API}/tool-connections/${c.id}`, { method: "PATCH", headers: H, body: JSON.stringify({ config, transportConfig: before.transport }) });
  if (!r.ok) { console.log("  PATCH", r.status, (await r.text()).slice(0, 300)); continue; }
  const after = db(id);
  console.log("  PATCH ok; onDemand now", JSON.stringify(after.config.onDemandTools ?? null),
    "| rest of config same:", strip(after.config) === strip(before.config),
    "| transport same:", JSON.stringify(after.transport) === JSON.stringify(before.transport),
    "| creds same:", JSON.stringify(after.creds) === JSON.stringify(before.creds) && JSON.stringify(after.refs) === JSON.stringify(before.refs),
    "| enabled/status:", after.enabled, after.status);
  const nowOn = after.config.onDemandTools?.enabled === true || after.config.onDemandTools === true || after.config.loadToolsOnDemand === true;
  if (nowOn !== enable) { console.error(`  FAILED: on-demand is ${nowOn ? "on" : "off"}, wanted ${enable ? "on" : "off"}`); process.exitCode = 1; }
}
