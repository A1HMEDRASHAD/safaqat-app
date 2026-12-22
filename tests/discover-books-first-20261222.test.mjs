import { readFileSync } from "node:fs";
import assert from "node:assert";
/* Superseded 2026-12-22 by Ahmed's mixed-shelves correction: Discover home
   alternates book/podcast/mixed shelves (see discover-mixed-shelves test).
   Kept guards: mixed grid, cross-category recommendation both directions. */
const disc = readFileSync(new URL("../www/js/discovery-engine.js", import.meta.url), "utf8");
const recs = readFileSync(new URL("../www/js/modules/category-recommendations.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../www/css/saad-redesign.css", import.meta.url), "utf8");
assert.ok(disc.includes('class="discover-mixed-grid"'), "mixed grid used");
assert.ok(css.includes(".discover-mixed-grid") && css.includes(".discover-pod-card"), "grid css present");
assert.ok(disc.includes("renderCrossRecommendHtml"), "cross recommend exists");
assert.ok(recs.includes("CROSS_CATEGORY_GROUPS"), "category synonym groups in shared engine");
assert.ok(disc.includes("getReadOrActiveBookIds()[0]"), "reading anchor -> podcast");
assert.ok(disc.includes("Store.podcastProgress"), "listening anchor -> books");
console.log("discover-books-first 1/1 (superseded by mixed shelves)");
