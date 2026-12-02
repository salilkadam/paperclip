import { describe, expect, it } from "vitest";
import { sanitizeInheritedPaperclipEnv } from "./server-utils.js";

describe("sanitizeInheritedPaperclipEnv", () => {
  it("drops the host-only Paperclip CLI command pointer", () => {
    expect(sanitizeInheritedPaperclipEnv({
      PAPERCLIPAI_CMD: "node /missing/paperclipai/dist/index.js",
      PAPERCLIP_RUNTIME_API_URL: "http://127.0.0.1:3100",
      PATH: "/usr/bin",
    })).toEqual({
      PAPERCLIP_RUNTIME_API_URL: "http://127.0.0.1:3100",
      PATH: "/usr/bin",
    });
  });
});

import { randomUUID } from "node:crypto";
import { runChildProcess, scrubInheritedServerSecrets } from "./server-utils.js";

describe("scrubInheritedServerSecrets", () => {
  it("drops server credentials by name and credentialed URLs by value, keeping the rest", () => {
    expect(scrubInheritedServerSecrets({
      DATABASE_URL: "postgres://app:pw@db:5432/x",
      GOOGLE_AUTH_TOKEN: "{}",
      BETTER_AUTH_SECRET: "s",
      KEYCLOAK_CLIENT_SECRET: "s",
      openai_api_key: "k",
      MINIO_ROOT_PASSWORD: "p",
      GOOGLE_APPLICATION_CREDENTIALS: "/x.json",
      CACHE_DSN: "redis://default:pw@redis:6379",
      SENTRY_URL: "https://abc123@sentry.example/1",
      HOOK_URL: "https://hooks.example/x?token=abc",
      DB_PASS: "p",
      KUBECONFIG: "/root/.kube/config",
      VAULT_ADDR: "http://vault:8200",
      PGPASSFILE: "/x",
      HTTPS_PROXY: "http://user:pw@proxy:3128",
      no_proxy: "localhost",
      PATH: "/usr/bin",
      HOME: "/paperclip",
      NODE_ENV: "production",
      PUBLIC_URL: "https://org.example",
    })).toEqual({ HTTPS_PROXY: "http://user:pw@proxy:3128", no_proxy: "localhost", PATH: "/usr/bin", HOME: "/paperclip", NODE_ENV: "production", PUBLIC_URL: "https://org.example" });
  });

  it("is applied by runChildProcess only when asked, and never to the run's own env", async () => {
    const marker = `SCRUB_TEST_SECRET_${randomUUID().replaceAll("-", "")}`;
    process.env[marker] = "server-value";
    process.env.SCRUB_TEST_DATABASE_LIKE = "postgres://u:p@h/db";
    try {
      const probe = `process.stdout.write(JSON.stringify({ inherited: process.env.${marker} ?? null, url: process.env.SCRUB_TEST_DATABASE_LIKE ?? null, own: process.env.OWN_API_KEY ?? null }))`;
      const run = (scrubInheritedSecrets: boolean) => runChildProcess(randomUUID(), process.execPath, ["-e", probe], {
        cwd: process.cwd(), env: { OWN_API_KEY: "granted" }, timeoutSec: 20, graceSec: 1, onLog: async () => {}, scrubInheritedSecrets,
      });
      expect(JSON.parse((await run(true)).stdout)).toEqual({ inherited: null, url: null, own: "granted" });
      expect(JSON.parse((await run(false)).stdout)).toEqual({ inherited: "server-value", url: "postgres://u:p@h/db", own: "granted" });
    } finally {
      delete process.env[marker];
      delete process.env.SCRUB_TEST_DATABASE_LIKE;
    }
  });
});
