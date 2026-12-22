import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const s = readFileSync(new URL("../www/js/settings-engine.js", import.meta.url), "utf8");
test("Me pill shows days left, expiry date and near-expiry warning", () => {
  assert.match(s, /subDaysLeft/);
  assert.match(s, /باقي لك \$\{subDaysLeft\} يوم/);
  assert.match(s, /subExpiringSoon = subDaysLeft !== null && subDaysLeft <= 7/);
  assert.match(s, /اشتراكك يقترب من الانتهاء — جدّده حتى لا ينقطع وصولك/);
});
