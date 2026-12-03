// Create (once) the company skill "tool-directory" from a generated SKILL.md and add it to
// every agent that has a skill list (adapterConfig.paperclipSkillSync.desiredSkills).
// Usage: PAPERCLIP_BOARD_KEY_FILE=~/.paperclip-board-key node install-skill.mjs <companyId> <SKILL.md> [go]
// Without "go" it is a dry run. Entries keep the agent's own format (string or {key, versionId}).
import fs from "node:fs";
const KEY_FILE = process.env.PAPERCLIP_BOARD_KEY_FILE;
if (!KEY_FILE || !fs.existsSync(KEY_FILE)) throw new Error("set PAPERCLIP_BOARD_KEY_FILE to a 0600 file holding a board key");
const key = fs.readFileSync(KEY_FILE, "utf8").trim();
const H = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
const API = "https://org.baisoln.com/api";
const [co, mdFile, mode] = process.argv.slice(2);
const GO = mode === "go";
const md = fs.readFileSync(mdFile, "utf8");
const desc = md.match(/^description: (.*)$/m)[1];
const ls = await (await fetch(`${API}/companies/${co}/skills`, { headers: H })).json();
let sk = (Array.isArray(ls) ? ls : ls.skills ?? ls.items).find((s) => s.slug === "tool-directory");
if (!sk && GO) {
  const r = await fetch(`${API}/companies/${co}/skills`, { method: "POST", headers: H, body: JSON.stringify({ name: "Tool directory", slug: "tool-directory", description: desc, markdown: md, idempotencyKey: `tool-directory-${co}` }) });
  const j = await r.json(); if (!r.ok) throw new Error(`create ${r.status} ${JSON.stringify(j).slice(0, 300)}`);
  sk = j.skill ?? j;
}
const skillKey = sk?.key ?? `company/${co}/tool-directory`;
console.log("skill", sk ? sk.id : "(would create)", skillKey);
const al = await (await fetch(`${API}/companies/${co}/agents`, { headers: H })).json();
let n = 0;
for (const a0 of Array.isArray(al) ? al : al.agents) {
  if (["terminated"].includes(a0.status)) continue;
  const a = await (await fetch(`${API}/agents/${a0.id}`, { headers: H })).json();
  const sync = a.adapterConfig?.paperclipSkillSync;
  if (!sync || !Array.isArray(sync.desiredSkills)) { console.log("  skip (no skill sync):", a.name, a.adapterType); continue; }
  if (sync.desiredSkills.includes(skillKey)) continue;
  n++;
  if (!GO) { console.log("  would add:", a.name); continue; }
  const next = { ...sync, desiredSkills: [...sync.desiredSkills, skillKey] };
  const r = await fetch(`${API}/agents/${a.id}`, { method: "PATCH", headers: H, body: JSON.stringify({ adapterConfig: { paperclipSkillSync: next } }) });
  const b = r.ok ? await (await fetch(`${API}/agents/${a.id}`, { headers: H })).json() : null;
  const ok = b && b.adapterConfig.paperclipSkillSync.desiredSkills.includes(skillKey) && sync.desiredSkills.every((s) => b.adapterConfig.paperclipSkillSync.desiredSkills.includes(s)) && b.adapterType === a.adapterType && JSON.stringify(Object.keys(b.adapterConfig).sort()) === JSON.stringify(Object.keys(a.adapterConfig).sort());
  console.log("  ", a.name, r.status, ok ? "ok" : "CHECK " + (await r.text?.().catch(() => "")));
}
console.log("agents to add:", n);
