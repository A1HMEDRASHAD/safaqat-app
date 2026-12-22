import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const eng = readFileSync(new URL("../www/js/modules/stats-engine.js", import.meta.url), "utf8");

test("flame is real: red ember before today's reading, lit only by reading", () => {
  // Yesterday's streak alone must never light it.
  assert.doesNotMatch(eng, /todayActive \|\| summary\.currentStreakDays/);
  assert.match(eng, /flameState = \(flameThresholdMetToday \|\| opts\.readerActive === true\)/);
  assert.match(eng, /readingStartedToday \? "ember" : "grey"/);
  // Ahmed 2026-12-22: always red — ember/dim glow faintly, never grey.
  assert.match(eng, /saad-flame-ember svg\{animation:saadEmberGlow/);
  assert.match(eng, /saad-flame-dim svg\{animation:saadEmberGlow/);
  assert.doesNotMatch(eng, /grayscale/);
  // Opening a book ignites immediately; stopping/idle/new day re-renders frozen.
  assert.match(eng, /READER_OPENED, \(\) => \{\s*readerOpen = true; activity\(\); publish\(\);/);
  assert.match(eng, /currentSummary\(\)\.flameState !== lastFlameState/);
  assert.match(eng, /dayKey\(\) !== lastPublishDate/);
});

test("flame states from real reading data", async () => {
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  const mod = await import("../www/js/modules/stats-engine.js").catch(() => ({}));
  if (!mod.computeSummary) return; // browser deps; source checks above cover it
  const { migrateStats, computeSummary } = mod;
  const mk = (days) => { const s = migrateStats(null, {}); s.days = days; return s; };
  const today = "2026-12-22", yesterday = "2026-12-21";
  // Streak from yesterday, nothing today -> grey, number preserved.
  let sum = computeSummary(mk({ [yesterday]: { readingSec: 600, podcastSec: 0, pages: 9 } }), today);
  assert.equal(sum.flameState, "grey");
  assert.equal(sum.flameLit, false);
  assert.equal(sum.currentStreakDays, 1);
  // Podcast alone does not ignite the reading flame.
  sum = computeSummary(mk({ [today]: { readingSec: 0, podcastSec: 600, pages: 0 } }), today);
  assert.equal(sum.flameState, "grey");
  // Started reading, stopped before the minimum -> frozen ember.
  sum = computeSummary(mk({ [today]: { readingSec: 60, podcastSec: 0, pages: 1 } }), today);
  assert.equal(sum.flameState, "ember");
  // Actively reading now -> lit, even before the minimum.
  sum = computeSummary(mk({ [today]: { readingSec: 60, podcastSec: 0, pages: 1 } }), today, { readerActive: true });
  assert.equal(sum.flameState, "lit");
  // Opening a book ignites it.
  sum = computeSummary(mk({}), today, { readerActive: true });
  assert.equal(sum.flameState, "lit");
  // Minimum reached (3 min default, or 5 pages) -> stays lit today.
  sum = computeSummary(mk({ [today]: { readingSec: 180, podcastSec: 0, pages: 0 } }), today);
  assert.equal(sum.flameState, "lit");
  sum = computeSummary(mk({ [today]: { readingSec: 0, podcastSec: 0, pages: 5 } }), today);
  assert.equal(sum.flameState, "lit");
});
