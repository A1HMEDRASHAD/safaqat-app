import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const s = readFileSync(new URL("../www/js/settings-engine.js", import.meta.url), "utf8");
const f = readFileSync(new URL("../www/js/modules/stats-engine.js", import.meta.url), "utf8");
test("prominent package card with name, countdown, details", () => {
  assert.match(s, /id="btn-me-package"/);
  assert.match(s, /packageDisplayName = pkgDoc\?\.name \|\| subDoc\?\.packageName/);
  assert.match(s, /يوم متبقٍ/);
  assert.match(s, /اشتركت في:/);
  assert.match(s, /مدة الباقة:/);
  assert.match(s, /#btn-acct-subscription, #btn-me-package/);
});
test("stats row not duplicated by a category wrapper", () => {
  assert.equal((s.match(/إحصائياتي وشعلتي/g) || []).length, 1);
});
test("ember flame is vivid red, not dimmed grey", () => {
  assert.match(f, /\.saad-flame-dim svg\{[^}]*opacity:\.94/);
  assert.match(f, /#C4324B/);
});
