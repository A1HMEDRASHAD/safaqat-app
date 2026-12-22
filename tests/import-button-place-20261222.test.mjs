import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const lib = readFileSync(new URL("../www/js/library-engine.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../www/css/saad-glass-v2.css", import.meta.url), "utf8");
test("زر الاستيراد كبسولة صغيرة بجانب عنوان مساحتي لا زر كبير تحته", () => {
  assert.ok(lib.includes('class="space-head"'));
  assert.ok(lib.includes('btn-lib-import'));
  assert.ok(!lib.includes('btn btn-primary btn-sm" id="btn-lib-import-top"'));
  assert.ok(css.includes(".space-head{"));
  assert.ok(css.includes(".btn-lib-import{"));
});
