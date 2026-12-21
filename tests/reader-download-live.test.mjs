import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const reader = readFileSync(new URL("../www/js/reader-engine.js", import.meta.url), "utf8");
const discovery = readFileSync(new URL("../www/js/discovery-engine.js", import.meta.url), "utf8");
const app = readFileSync(new URL("../www/js/app.js", import.meta.url), "utf8");
test("cloud pdf opens from full bytes before range streaming", () => {
  const bytes = reader.indexOf("البايتات الكاملة أولاً");
  const range = reader.indexOf("openPdfViaBridge({", bytes);
  assert.ok(bytes > 0 && range > bytes);
});
test("download success updates live button to downloaded", () => {
  assert.match(discovery, /تم التحميل — محفوظ بدون إنترنت/);
  assert.match(discovery, /document\.querySelector\("#btn-detail-offline"\)/);
});
test("reader modules cache-busted", () => {
  assert.match(app, /reader-engine\.js\?v=20261221reader2/);
  assert.match(app, /discovery-engine\.js\?v=20261221reader2/);
});
