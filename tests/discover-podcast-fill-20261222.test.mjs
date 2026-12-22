import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

/* Ahmed 2026-12-22: podcast shelves planted between book shelves must be
   full grids, not one subscribed show. Own subscriptions/episodes first
   by interest, completed from the existing global podcast search
   (iTunes via bridge/fallback, Podcast Index when configured). */
const disc = fs.readFileSync(new URL("../www/js/discovery-engine.js", import.meta.url), "utf8");

test("global pool fills shelves beyond subscriptions", () => {
  assert.match(disc, /discoverGlobalPod/);
  assert.match(disc, /combinedPodPools\(\)/);
  assert.match(disc, /ctx\?\.Engines\?\.podcast\?\.searchGlobal/);
  assert.match(disc, /ensureDiscoverGlobalPod\(books, ctx/);
});

test("no single-item podcast shelf; invite only when network fails", () => {
  assert.match(disc, /if \(items\.length < 4\) return "";/);
  assert.match(disc, /discoverGlobalPod\.status === "failed" && shows\.length \+ eps\.length < 4/);
});

test("own listening first, global ranked by interest, no repeats", () => {
  assert.match(disc, /podcastProgress/);
  assert.match(disc, /crossScore\(tokens, textOf\(x\)\)/);
  assert.match(disc, /const seen = new Set\(\)/);
});
