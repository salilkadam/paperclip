#!/usr/bin/env node
/**
 * fix-agent-drive-access.mjs — make the Loc-* MCP tools reach agent RUNTIMEs.
 *
 * Google is no longer reached through Loc-Google Workspace (disabled; owner 2026-12-02: all agent
 * Google access goes through Connect Hub). Its install and the old Drive instructions block were removed
 * from this script; agents-drive-via-connect-hub.mjs writes the Drive instructions now.
 *
 * Root cause this script fixes: a connection being "active" with a company-
 * scoped tool PROFILE binding is NOT enough. buildPaperclipRuntimeMcpServers
 * only injects connections that are also PRESENT in tool_connection_installs
 * (company-scoped install rows cover every agent in the company). Without an
 * install row the tools are permitted-but-uninstalled and never appear in a run.
 *
 * What it does (idempotent):
 *  1. PUT /tool-connections/:id/installs -> [{targetType:"company"}] for every
 *     Loc-* connection (Loc-OpenProject keeps its two explicit agent installs).
 *
 * Run from inside the bionic-org app pod (API on localhost:3100):
 *   PAPERCLIP_BOARD_TOKEN=pcp_board_... node - < fix-agent-drive-access.mjs
 * Mint the board token per the repo runbook (board_api_keys, short expiry) and
 * revoke it afterwards.
 */

import fs from "node:fs";

const BASE = process.env.PAPERCLIP_API_URL || "http://localhost:3100";
const TOKEN = process.env.PAPERCLIP_BOARD_TOKEN || fs.readFileSync("/tmp/.bk", "utf8").trim();
const COMPANY = "62d63984-df6c-49be-981c-1273f68a451c";
const H = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" };

// connection id -> desired installs (PUT is a full replace of the install set)
const company = [{ targetType: "company", targetId: COMPANY }];
const INSTALLS = {
  "7ba9667a-88e9-43e9-8082-6b57f66aab27": company, // Loc-AI
  "e72d695c-d42b-445e-b99d-8fa0591867f0": company, // Loc-API Gateway
  "9c736f34-b456-4b5a-a3a3-b8668548ef46": company, // Loc-Calculator
  "56fafa0a-9c37-4f5a-af91-046128bc9fcb": company, // Loc-ComfyUI
  "030832b3-74c8-4111-813c-6b92134ff38a": company, // Loc-DocFiles
  "5df0dec3-2f38-4b93-9d54-e8e08b339cd2": company, // Loc-FFmpeg
  "24baecfb-6268-4ad6-8579-b159da0ff804": company, // Loc-Figma
  "d41ff6a5-014a-4790-a489-b088ea13c885": company, // Loc-Gen3D
  "adbb9e9a-87ad-41cf-b883-2392de774b52": company, // Loc-GenImage
  "4f01758e-8445-4807-a8a6-b64a68cfdba9": company, // Loc-Langfuse
  "30e8184b-3e08-4b11-adc2-26e24b33540f": company, // Loc-Leffa
  "2fe5219f-3995-4eeb-815e-3531b6305903": company, // Loc-Mail
  "bb4a146b-4227-4e30-b0b5-14a78e0e21f0": company, // Loc-MeiliSearch
  "61d8070f-8182-4e2a-920b-4c88243a79ef": company, // Loc-MinIO
  "c260381e-53fe-42ed-a7a4-a3f7ba583146": company, // Loc-PDF
  "4f49eafd-5f0d-4082-be8b-dc8d9facdd5d": company, // Loc-Postgres
  "b67797f2-0848-4b08-adf2-3a97c4aca1cb": company, // Loc-Redis
  // Loc-OpenProject: company-wide PLUS the two pre-existing agent installs.
  "87bf8273-ae50-4037-9bc6-966f55e23173": [
    ...company,
    { targetType: "agent", targetId: "6c3d9ec8-604d-4621-98b3-761931c72225" },
    { targetType: "agent", targetId: "80214764-0c4d-43d5-b495-4cc8eee1b0d0" },
  ],
};

async function api(method, path, body) {
  const r = await fetch(BASE + "/api" + path, {
    method,
    headers: H,
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  let j;
  try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 200) }; }
  return { s: r.status, j };
}

const report = { installs: [] };

for (const [conn, installs] of Object.entries(INSTALLS)) {
  const r = await api("PUT", `/tool-connections/${conn}/installs`, { installs });
  report.installs.push(`${conn.slice(0, 8)} -> ${r.s}${r.s >= 300 ? " " + JSON.stringify(r.j).slice(0, 160) : ""}`);
}

console.log(JSON.stringify(report, null, 1));
