import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("preview Google login explains and opens official login; email stays", () => {
  const fb = readFileSync(new URL("../www/js/firebase-config.js", import.meta.url), "utf8");
  const app = readFileSync(new URL("../www/js/app.js", import.meta.url), "utf8");
  assert.ok(fb.includes('"raw.githack.com"') && fb.includes("auth/unauthorized-domain"));
  assert.ok(fb.includes("https://app.safaqatkitabiya.com/app/#login"));
  assert.ok(app.includes("دخول Google لا يعمل من رابط المعاينة"));
  assert.ok(fb.includes("signInWithEmailAndPassword"), "email login unchanged");
  assert.ok(fb.includes("signInWithPopup"), "official Google login unchanged");
});
