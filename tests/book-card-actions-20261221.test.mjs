import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync("www/js/app.js","utf8");
const disc = readFileSync("www/js/discovery-engine.js","utf8");
const core = readFileSync("www/js/core-sync.js","utf8");
const css = readFileSync("www/css/saad-redesign.css","utf8");
test("لا كبسولة حالة فوق الغلاف في البطاقتين", () => {
  assert.doesNotMatch(app, /badgeHtml/); assert.doesNotMatch(disc, /badgeHtml/);
});
test("عمود أيقونات: حالة ثم عين ثم قلب", () => {
  const seg = disc.slice(disc.indexOf("book-cover-actions"), disc.indexOf("book-card-body"));
  assert.ok(seg.indexOf("bookStatusButtonHtml") < seg.indexOf("data-quick-peek"));
  assert.ok(seg.indexOf("data-quick-peek") < seg.indexOf("data-toggle-fav"));
  assert.match(css, /\.book-cover-actions\{[^}]*flex-direction:column/);
});
test("أيقونة الحالة تختلف تلقائياً والضغط يظهر النص", () => {
  assert.match(core, /book-open-check.*متاح لك للقراءة/s);
  assert.match(core, /message-circle.*للاستعراض والمناقشة فقط/s);
  assert.match(core, /data-book-status/);
  assert.match(app, /closest\("\[data-book-status\]"\)[\s\S]*showToast/);
});
