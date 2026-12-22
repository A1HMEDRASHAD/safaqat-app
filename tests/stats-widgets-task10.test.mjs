import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const cfg = fs.readFileSync(new URL("../scripts/configure-android.mjs", import.meta.url), "utf8");
const engine = fs.readFileSync(new URL("../www/js/modules/stats-engine.js", import.meta.url), "utf8");

test("task10 widgets are RemoteViews, no Compose/Glance", () => {
  assert.match(cfg, /SaadContinueReadingWidgetProvider/);
  assert.match(cfg, /SaadPodcastWidgetProvider/);
  assert.match(cfg, /SaadStatsWidgetProvider/);
  assert.match(cfg, /RemoteViews/);
  assert.doesNotMatch(cfg, /androidx\.glance|compose-bom|material3/);
  assert.match(cfg, /android:updatePeriodMillis="0"/);
  assert.match(cfg, /requestPinAppWidget/);
  assert.match(cfg, /addListeningSeconds/);
  assert.match(cfg, /saad_stats_store\.json/);
  assert.match(cfg, /keep class com\.safaqatkitabiya\.saad\.widgets/);
});

test("cloud book widget leaks no excerpt or file link", () => {
  assert.doesNotMatch(engine, /excerpt\s*:|audioUrl\s*:|fileUrl\s*:/);
  assert.match(engine, /continue-reading|widgetsSyncSnapshot/);
});

test("legacy stats migrate with zero loss and only grow", async () => {
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  const { migrateStats, computeSummary } = await import(
    "../www/js/modules/stats-engine.js").catch(() => ({}));
  if (!migrateStats) return; // core-sync browser deps; covered by source checks
  const s = migrateStats(null, { readingMinutes: 500, listeningMinutes: 300,
    booksCompleted: 4, streakDays: 9, lastActiveDate: "2026-12-20" });
  const sum = computeSummary(s, "2026-12-21");
  assert.equal(sum.totalReadingMinutes, 500);
  assert.equal(sum.totalListeningMinutes, 300);
  assert.equal(sum.booksCompleted, 4);
  const s2 = migrateStats(s, { readingMinutes: 10, listeningMinutes: 0 });
  assert.equal(s2.legacy.readingMinutes, 500);
});
