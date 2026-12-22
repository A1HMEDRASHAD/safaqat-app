import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

/* Ahmed 2026-12-22: book page suggested no podcast because recs came only
   from his subscriptions. Clarified: suggest NEW podcasts from global by
   category, and market house books strongly inside show/episode pages —
   category first, then closest/most prominent, section never disappears. */
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const src = read("www/js/modules/category-recommendations.js");

test("podcast recs are new from global search by category synonyms", () => {
  assert.match(src, /export function categorySearchTerms/);
  assert.match(src, /ctx\?\.Engines\?\.podcast\?\.searchGlobal/);
  assert.match(src, /data-rec-global/);
  // current subscriptions excluded from the fresh pool
  assert.match(src, /subFeeds\.has/);
  assert.match(src, /freshShows/);
  // scroll preserved when results arrive
  assert.match(src, /scrollTop = before/);
  // kids mode untouched
  assert.match(src, /isKidsModeActive\(\)/);
});

test("house books always fill show/episode pages, category first", () => {
  assert.match(src, /export function pickHouseBooks/);
  assert.match(src, /categoryScore\(tokens, bookMatchText\(b\)\) \* 100/);
  assert.match(src, /ratingAvg/);
  assert.match(src, /const books = pickHouseBooks/);
  assert.doesNotMatch(src, /اشترِ الآن|أضف إلى السلة|data-buy/);
});
