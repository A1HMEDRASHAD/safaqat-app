import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
test("مطابقة مؤلف SAAD عبر الجسر", () => {
  assert.match(read("../www/js/firebase-config.js"), /getMyAuthor/);
  assert.match(read("../www/js/core-sync.js"), /BridgeClient\.getMyAuthor/);
});
