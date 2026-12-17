import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const cfg = fs.readFileSync(new URL("../scripts/configure-android.mjs", import.meta.url), "utf8");
const cap = JSON.parse(fs.readFileSync(new URL("../capacitor.config.json", import.meta.url), "utf8"));
const core = fs.readFileSync(new URL("../www/js/core-sync.js", import.meta.url), "utf8");
test("app name is SAAD only", () => {
  assert.equal(cap.appName, "SAAD");
  assert.match(cfg, /appDisplayName = "SAAD"/);
  assert.doesNotMatch(cfg, /صاد \| صفقات كتابية/);
});
test("clone support: no shared identity blockers, per-profile device id", () => {
  assert.match(cfg, /CLONE_SUPPORTED/);
  assert.match(cfg, /sharedUserId/);
  assert.match(cfg, /singleTop/);
  assert.match(core, /localStorage\.getItem\(DEVICE_ID_KEY\)/);
});
