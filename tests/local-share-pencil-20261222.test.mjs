import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const lib = fs.readFileSync(new URL("../www/js/library-engine.js", import.meta.url), "utf8");
const gw = fs.readFileSync(new URL("../www/js/modules/file-gateways.js", import.meta.url), "utf8");
const cfg = fs.readFileSync(new URL("../scripts/configure-android.mjs", import.meta.url), "utf8");
test("local book edit lives behind pencil, share uses edited name", () => {
  assert.match(lib, /btn-studio-edit-meta[\s\S]*?data-lucide="pencil"/);
  assert.match(lib, /openEditMetaSheet/);
  assert.doesNotMatch(lib, /<!-- استوديو تعديل بيانات الكتاب المحلي -->/);
  assert.match(lib, /fileName: updatedFileName/);
  assert.match(lib, /shareAuthor/);
  assert.match(gw, /displayFileName: options\.fileName/);
  assert.match(cfg, /displayFileName/);
  assert.match(cfg, /new File\(act\.getCacheDir\(\), "share"\)/);
  // Generator is a JS template literal: backslashes must be doubled again
  // so the generated Java string stays valid (build 1.6.0 run 40 broke here).
  assert.ok(cfg.includes(String.raw`.replaceAll("[\\\\\\\\/:*?\\"<>|\\\\p{Cntrl}]", " ")`));
});
