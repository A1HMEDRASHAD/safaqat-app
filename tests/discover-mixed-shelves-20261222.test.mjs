import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

/* Ahmed 2026-12-22 correction: Discover home is a mixed content feed —
   alternating shelves (books, books of another category, podcast grid,
   podcast grid, mixed same-category book+podcast, books, podcast…),
   not all books on top and podcast below. Capsules stay the
   classification path above the mix; Library/Podcast/My Space unchanged. */
const disc = fs.readFileSync(new URL("../www/js/discovery-engine.js", import.meta.url), "utf8");
const recs = fs.readFileSync(new URL("../www/js/modules/category-recommendations.js", import.meta.url), "utf8");

test("alternating mixed shelf pattern in Ahmed's order", () => {
  assert.match(disc, /renderMixedShelvesHtml\(books, smartRows, ctx\)/);
  assert.ok(disc.includes('["book", "book", "pod", "audio", "mixed", "book", "pod", "book", "audio", "mixed", "pod", "book", "pod"]'));
  assert.match(disc, /data-shelf-kind="books"/);
  assert.match(disc, /data-shelf-kind="podcast"/);
});

test("category book shelves + podcast shelves + mixed same-category shelf", () => {
  assert.match(disc, /byCategory/);
  assert.ok(disc.includes('podShelf("بودكاست"'));
  assert.ok(disc.includes('podShelf("حلقات بودكاست"'));
  assert.match(disc, /renderCrossRecommendHtml\(books, ctx, used, cat\)/);
  assert.ok(recs.includes("CROSS_CATEGORY_GROUPS"), "shared category engine");
});

test("no empty shelves, no repeats across shelves", () => {
  assert.match(disc, /const used = \{ books: new Set\(\), shows: new Set\(\), eps: new Set\(\) \}/);
  assert.match(disc, /if \(items\.length < 2\) return "";/);
  assert.match(disc, /while \(!html && queues\[kind\]\.length\)/);
});

test("capsules filter above the mix; standalone podcast section only on podcast path", () => {
  assert.match(disc, /discover-chips-row/);
  assert.ok(disc.includes('${discoverState.contentType === "podcast" ? renderDiscoverPodcastHtml(ctx) : ""}'));
  assert.match(disc, /!isFiltered\s*\n?\s*\? renderMixedShelvesHtml/);
});
