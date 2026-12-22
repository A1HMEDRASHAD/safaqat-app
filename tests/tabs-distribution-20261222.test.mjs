import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("discover mixed, library all cloud, my space personal", () => {
  const lib = readFileSync(new URL("../www/js/library-engine.js", import.meta.url), "utf8");
  assert.ok(lib.includes("const subscriptionBooks = visibleCloudBooks;"), "library = all cloud books");
  assert.ok(!lib.includes("visibleCloudBooks.filter((b) => canReadBookFull(b))"), "not subscription-only");
  assert.ok(lib.includes("يحتاج اشتراكاً") && lib.includes("غير متاح للقراءة"), "readable state badges");
  assert.ok(lib.includes("تنزيلاتك وملفات جهازك واقتباساتك وتقدمك"), "my space personal");
  assert.ok(lib.includes("ملفاتي المحلية") && lib.includes("اقتباساتي وإشاراتي"), "personal tabs stay in my space");
});
