import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../www/js/settings-engine.js", import.meta.url), "utf8");
test("all settings restored: security/2FA, delete, about, policy visible", () => {
  assert.match(src, /const allowed = kids \?/);
  assert.match(src, /panel\.hidden = false/);
  assert.match(src, /btn-set-security-panel/);
  assert.match(src, /location\.hash = "security"/);
  assert.match(src, /btn-set-delete-account/);
  assert.match(src, /data-set-page="about"/);
  assert.match(src, /data-set-page="privacy"/);
  assert.match(src, /data-set-page="terms"/);
  assert.doesNotMatch(src, /if \(!owner\) \{\s*\["#btn-set-edit-account"/);
});
