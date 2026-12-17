import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const core = readFileSync(new URL("../www/js/core-sync.js", import.meta.url), "utf8");
const discovery = readFileSync(new URL("../www/js/discovery-engine.js", import.meta.url), "utf8");
const portal = readFileSync(new URL("../www/js/author-portal.js", import.meta.url), "utf8");

test("normalizeBookRecord يحذف الحقول الخاصة ويضبط hasEbook", () => {
  assert.match(core, /ebookKey: _legacyKey, ebookUrl: _legacyUrl, authorEmail: _legacyEmail/);
  assert.match(core, /const hasEbook = d\.hasEbook === true/);
  assert.doesNotMatch(core, /authorEmail: String\(d\.authorEmail/);
  assert.doesNotMatch(core, /book\.authorEmail/);
});

test("ملكية المؤلف عبر authorId لا بريد الكتاب", () => {
  assert.match(core, /export function isOwnAuthorBook/);
  assert.match(core, /authorProfile\?\.id/);
  assert.doesNotMatch(discovery, /b\.authorEmail/);
  assert.doesNotMatch(portal, /b\.authorEmail/);
});
