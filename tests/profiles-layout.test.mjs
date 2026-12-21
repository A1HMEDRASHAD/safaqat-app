import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const js = readFileSync(new URL("../www/js/settings-engine.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../www/css/saad-redesign.css", import.meta.url), "utf8");
test("profiles count is a capsule, cards equal and badges aligned", () => {
  assert.match(js, /class="profiles-count" dir="ltr"/);
  assert.doesNotMatch(js, /stat-pill neutral">\$\{Store\.profiles\.length\}/);
  assert.match(css, /\.profiles-count\{[^}]*height:30px[^}]*border-radius:999px[^}]*white-space:nowrap/);
  assert.match(css, /\.profiles-netflix-grid\{[^}]*grid-auto-rows:1fr/);
  assert.match(css, /\.profile-tile-card\{[^}]*height:100%[^}]*min-height:172px/);
  assert.match(css, /\.profile-tile-badges\{margin-top:auto;min-height:26px/);
  assert.match(css, /\.profile-badge\{[^}]*height:26px[^}]*border-radius:999px/);
});
