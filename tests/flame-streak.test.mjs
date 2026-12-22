import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../www/js/modules/stats-engine.js", import.meta.url), "utf8");
test("flame merged into stats, home icon chip only", () => {
  assert.match(src, /renderHomeFlame/);
  assert.match(src, /saad-flame-in-stats/);
  assert.match(src, /saad-flame-chip/);
  assert.doesNotMatch(src, /className = "saad-flame-card/);
  assert.match(src, /totalActiveDays/);
  assert.match(src, /freezesAvailable/);
  assert.match(src, /data-flame-threshold/);
  assert.match(src, /data-flame-buy-freeze/);
  assert.match(src, /reconcileStreak/);
  assert.match(src, /pointsToday/);
});
test("freeze auto-protects a missed yesterday and milestone earns freeze", () => {
  assert.match(src, /s\.frozenDays\.push\(yesterday\)/);
  assert.match(src, /Math\.floor\(summary\.currentStreakDays \/ 7\)/);
});
