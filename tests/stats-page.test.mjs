import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
test("animated flame chip opens dedicated stats/flame/goals page, not settings", () => {
  const eng = read("www/js/modules/stats-engine.js");
  const app = read("www/js/app.js");
  const set = read("www/js/settings-engine.js");
  const deep = read("www/js/modules/deep-links-shortcuts.js");
  // chip: animated flame + number, navigates to stats page
  assert.match(eng, /saad-flame-chip/);
  assert.match(eng, /SaadNavigate\?\.\("stats"\)/);
  assert.doesNotMatch(eng, /SaadNavigate\?\.\("settings"\)/);
  assert.match(eng, /saadFlameFlicker/);
  // dedicated page with flame, stats tiles, goals tools
  assert.match(eng, /function renderStatsPage/);
  assert.match(eng, /saad-stats-page/);
  assert.match(eng, /window\.SaadStatsPage = renderStatsPage/);
  assert.match(eng, /data-stats-goal/);
  assert.match(eng, /data-flame-threshold/);
  assert.match(eng, /data-flame-buy-freeze/);
  // route exists; deep link goes to the page itself
  assert.match(app, /page === "stats"/);
  assert.match(deep, /navigate\?\.\("stats"\)/);
  // nothing of it left in settings/account
  assert.doesNotMatch(set, /stats-widget|reading-streak-banner/);
});
