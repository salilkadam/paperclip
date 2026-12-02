// node --test deploy/scripts/agents-drive-via-connect-hub.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { rewrite, section } from "./agents-drive-via-connect-hub.mjs";

const co = { name: "Reliora", root: "ROOT", shared: "SHARED", folders: { CEO: "CEOFOLDER" } };
const block = section(co, "CEO");
const OLD = "<!-- BEGIN bionic-org:google-drive-artifacts -->\n## old\ngw_create_file {...}\n<!-- END bionic-org:google-drive-artifacts -->";
const LEGACY = "## Google Drive artifact publication (mandatory)\n\nuse gw_create_file with tenant_id \"base\"\n- more";

test("appends the section when there is none", () => {
  const out = rewrite("# Role\n\nDo things.\n", block);
  assert.equal(out, "# Role\n\nDo things.\n\n" + block + "\n");
});

test("replaces the old marker block in place, keeping text after it", () => {
  const out = rewrite(`# Role\n\n${OLD}\n\n## Later\nkeep me\n`, block);
  assert.ok(!out.replace(block, "").includes("gw_create_file"));
  assert.ok(out.indexOf(block) < out.indexOf("## Later"));
  assert.ok(out.includes("## Later\nkeep me"));
});

test("removes the unmarked legacy section up to the next heading", () => {
  const out = rewrite(`# Role\n\n${LEGACY}\n\n## Next\nstay\n`, block);
  assert.ok(!out.includes("artifact publication"));
  assert.ok(!out.replace(block, "").includes("gw_create_file"));
  assert.ok(out.includes("## Next\nstay"));
  assert.ok(out.endsWith(block + "\n"));
});

test("removes a legacy section that ends the file and one that precedes the old block", () => {
  assert.ok(!rewrite(`# Role\n\n${LEGACY}`, block).replace(block, "").includes("gw_"));
  const out = rewrite(`# Role\n\n${LEGACY}\n\n${OLD}\n\n## Tail\nx`, block);
  assert.ok(!out.replace(block, "").includes("gw_"));
  assert.equal(out.split(block).length, 2);
  assert.ok(out.includes("## Tail\nx"));
});

test("is idempotent and collapses duplicate blocks to one", () => {
  const once = rewrite(`# Role\n\n${OLD}\n`, block);
  assert.equal(rewrite(once, block), once);
  const dup = rewrite(`${once}\n\n${OLD}\n`, block);
  assert.equal(dup.split("BEGIN bionic-org:").length, 2);
});

test("an outdated Connect Hub block is replaced, not duplicated", () => {
  const stale = section({ ...co, shared: "OLDSHARED" }, "CEO");
  const out = rewrite(`# Role\n\n${stale}\n`, block);
  assert.ok(!out.includes("OLDSHARED"));
  assert.equal(out.split("BEGIN bionic-org:").length, 2);
});

test("an agent without a role folder is sent to _shared with a name prefix", () => {
  const s = section(co, "Partner Ops");
  assert.ok(s.includes('"Partner Ops - "'));
  assert.ok(s.includes('`parent_folder_id` ("SHARED")'));
  assert.ok(!/gw_create|tenant_id/.test(s.replace("Never use `gw_*` tools", "")));
});

test("the legacy section stops at a level-1/3 heading, a comment or a code fence", () => {
  for (const tail of ["# Top\nkeep", "### Sub\nkeep", "<!-- note -->\nkeep", "```\n## x\n```\nkeep"]) {
    const out = rewrite(`A\n\n${LEGACY}\n${tail}\n`, block);
    assert.ok(out.includes(tail), tail);
    assert.ok(!out.replace(block, "").includes("gw_create_file"), tail);
  }
});
