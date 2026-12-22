import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const stats = readFileSync(new URL("../www/js/modules/stats-engine.js", import.meta.url), "utf8");
const app = readFileSync(new URL("../www/js/app.js", import.meta.url), "utf8");

test("flame fairness: legacy streak never resurrects a dead current streak", () => {
  assert.doesNotMatch(stats, /current = num\(s\.legacy\.streakDays\)/);
  assert.match(stats, /best = Math\.max\(num\(s\.bestStreakDays\), current, num\(s\.legacy\.streakDays\)\)/);
});
test("flame fairness: counted pages persist in today's state", () => {
  assert.match(stats, /day\.seenPageKeys/);
  assert.doesNotMatch(stats, /const seenPages = new Set/);
});
test("flame fairness: freeze settlement walks every missed day", () => {
  assert.match(stats, /while \(cursor < today\)/);
  assert.match(stats, /s\.freezesAvailable = num\(s\.freezesAvailable\) - 1/);
});
test("flame fairness: milestones reset when the streak breaks", () => {
  assert.match(stats, /streakBroken/);
  assert.match(stats, /s\.freezeMilestones = \[\]/);
});
test("entry gate: account + versioned terms, no guest route", () => {
  assert.match(app, /TERMS_VERSION = "/);
  assert.match(app, /entryGateNeeded\(\)/);
  assert.match(app, /loginReturnRoute = full/);
  assert.match(app, /auth-terms-check/);
  assert.match(app, /data-open-terms="terms"/);
  assert.match(app, /data-open-terms="privacy"/);
  assert.doesNotMatch(app, /btn-auth-guest|دخول كضيف|continue as guest/i);
});
test("entry page: create-account and sign-in options are both clear", () => {
  assert.match(app, /data-entry-mode="register"/);
  assert.match(app, /data-entry-mode="login"/);
});
test("biometric lock: one tappable biometrics icon, simple term, no app logo", () => {
  const html = readFileSync(new URL("../www/index.html", import.meta.url), "utf8");
  const gen = readFileSync(new URL("../scripts/configure-android.mjs", import.meta.url), "utf8");
  assert.match(html, /biometric-lock-icon/);
  assert.match(html, /مغلق بالسمات الحيوية/);
  assert.match(gen, /fingerprint_dialog_fp_icon/);
  assert.match(gen, /مغلق بالسمات الحيوية/);
  assert.doesNotMatch(gen, /ImageView logo = new ImageView/);
});
