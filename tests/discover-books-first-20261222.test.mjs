import { readFileSync } from "node:fs";
import assert from "node:assert";
const disc = readFileSync(new URL("../www/js/discovery-engine.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../www/css/saad-redesign.css", import.meta.url), "utf8");
// الكتب أولاً: استدعاء البودكاست بعد قسم مكتبة الدار، لا فوقه
const catalogAt = disc.indexOf('id="discover-catalog-section"');
const podcastCallAt = disc.indexOf("renderDiscoverPodcastHtml(ctx) : \"\"}");
assert.ok(catalogAt > 0 && podcastCallAt > catalogAt, "podcast section below books catalog");
// شبكة مختلطة أنيقة للبودكاست والمختلط
assert.ok(disc.includes('class="discover-mixed-grid"'), "mixed grid used");
assert.ok(css.includes(".discover-mixed-grid") && css.includes(".discover-pod-card"), "grid css present");
// توصية متقاطعة من نفس الفئة بالاتجاهين
assert.ok(disc.includes("renderCrossRecommendHtml"), "cross recommend exists");
assert.ok(disc.includes("CROSS_CATEGORY_GROUPS"), "category synonym groups");
assert.ok(disc.includes("getReadOrActiveBookIds()[0]"), "reading anchor -> podcast");
assert.ok(disc.includes("Store.podcastProgress"), "listening anchor -> books");
console.log("discover-books-first 1/1");
