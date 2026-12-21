import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const js = readFileSync(new URL("../www/js/discovery-engine.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../www/css/saad-discovery.css", import.meta.url), "utf8");
test("لا شريط تقدم يعترض أزرار صفحة الكتاب", () => {
  assert.ok(!js.includes("offline-progress"));
  assert.ok(!js.includes("dl-progress"));
});
test("بطاقة التحميل خضراء تم التحميل والحجم نص عادي", () => {
  assert.ok(js.includes("btn-downloaded"));
  assert.ok(js.includes('"تم التحميل"') || js.includes(">تم التحميل<"));
  assert.ok(js.includes("offline-size-note"));
  assert.ok(css.includes(".btn-downloaded"));
  assert.ok(css.includes("background: none"));
});
