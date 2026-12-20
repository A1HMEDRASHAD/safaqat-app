import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync(new URL("../www/index.html", import.meta.url), "utf8");
const js = fs.readFileSync(new URL("../www/js/app.js", import.meta.url), "utf8");
const core = fs.readFileSync(new URL("../www/js/core-sync.js", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../www/css/saad-redesign.css", import.meta.url), "utf8");

// صفحة بحث مستقلة بدون نافذة منبثقة
assert.ok(html.includes('id="btn-open-smart-search"'), "top search icon preserved");
assert.ok(html.includes('id="search-page"'), "dedicated search page section");
assert.ok(!html.includes('id="search-overlay"'), "no popup search overlay");

// أدوات البحث الكاملة والتصفية
for (const type of ["all", "book", "author", "podcast", "episode", "local"]) {
  assert.ok(html.includes(`data-search-filter="${type}"`), `missing filter chip: ${type}`);
}
for (const id of [
  "search-sort",
  "btn-search-free",
  "btn-search-offline",
  "btn-search-share",
  "btn-search-reset",
  "btn-clear-search",
  "search-result-count",
  "btn-search-load-more"
]) {
  assert.ok(html.includes(`id="${id}"`), `missing control #${id}`);
}
assert.ok(html.includes('value="popularity"'), "popularity sort option");
assert.ok(html.includes('aria-label="ابحث عن كتاب، كاتب، بودكاست، أو ملف محلي"'));

// منطق آمن: لا سباق closeSmartSearch() قبل navigate()، حذف عنصر منفرد، ترتيب كامل قبل التصفية، ومزامنة الرابط
assert.ok(js.includes('page === "search"') && js.includes('navigate("search")'));
assert.ok(js.includes("removeRecentSearch") && core.includes("export async function removeRecentSearch"));
assert.ok(!/closeSmartSearch\(\);\s*(?:if\s*\([^)]+\)\s*)?navigate\(/.test(js), "no history.back race before navigate");
assert.ok(js.includes("Math.max(pool.length, 500)"), "rank full pool before filtering");
assert.ok(js.includes("syncSaadSearchUrl()"), "sync q/type/sort/filters to hash URL");
assert.ok(js.includes("kids && (type === \"author\" || type === \"podcast\" || type === \"episode\")"), "kids mode hides restricted chips");

// CSS: بدون ضبابية على البطاقة الكاملة، تباين WCAG AA، وموضع شريط ثابت أسفل الترويسة
assert.match(css, /\.search-page-card\s*\{[^}]*backdrop-filter:\s*none\s*!important/s);
assert.match(css, /\.search-filter-chip\.is-active\s*\{[^}]*#C8374F/s);
assert.match(css, /html\[data-sfq-theme="light"\]\s+\.search-filter-chip\.is-active\s*\{[^}]*#C4324B/s);
assert.match(css, /\.search-page\s+\.search-bar-row\s*\{[^}]*var\(--header-height/s);
assert.ok(!css.includes("#9E1B32"), "no stale garnet fallback in search styles");

console.log("saad search page OK");
