import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../www/js/app.js", import.meta.url), "utf8");
test("مكتبتي بأيقونة عصرية library-big لا book-open القديمة", () => {
  assert.ok(!/id: "library", icon: "book-open"/.test(app));
  assert.ok(!/id: "library",\s+icon: "book-open"/.test(app));
  assert.equal((app.match(/library-big/g) || []).length, 6);
});
