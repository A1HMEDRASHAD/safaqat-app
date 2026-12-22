import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

/* Ahmed 2026-12-22: recommendations inside the book page, the podcast
   show page, and the episode page (episode category, else its show's).
   One shared engine; no second copy of the synonym groups. */
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const moduleSrc = read("www/js/modules/category-recommendations.js");
const discovery = read("www/js/discovery-engine.js");
const podcast = read("www/js/podcast-engine.js");

test("one shared category engine, used by discover + all three detail pages", () => {
  assert.match(moduleSrc, /CROSS_CATEGORY_GROUPS/);
  assert.doesNotMatch(discovery, /const CROSS_CATEGORY_GROUPS/);
  assert.match(discovery, /from "\.\/modules\/category-recommendations\.js"/);
  assert.match(podcast, /from "\.\/modules\/category-recommendations\.js"/);
  // book page: podcast/episodes of the book category, self excluded
  assert.match(discovery, /anchorText: bookAnchorText\(book\)/);
  assert.match(discovery, /excludeBookIds: \[book\.id\]/);
  // show page: similar shows (no episodes) + house books, self excluded
  assert.match(podcast, /anchorText: showAnchorText\(show\)/);
  assert.match(podcast, /excludeShowIds: \[show\.id\]/);
  assert.match(podcast, /includeEpisodes: false/);
  // episode page: episode category first, show genre fallback, self excluded
  assert.match(podcast, /anchorText: episodeAnchorText\(ep,/);
  assert.match(podcast, /excludeEpisodeIds: \[ep\.id\]/);
  assert.match(moduleSrc, /return own \|\|/);
});

test("matching excludes self, dedupes, limits, and hides empty sections", () => {
  assert.match(moduleSrc, /excluded\.has\(id\) \|\| seen\.has\(id\)/);
  assert.match(moduleSrc, /\.slice\(0, limit\)/);
  assert.match(moduleSrc, /if \(!cardsHtml\.length\) return ""/);
  assert.match(moduleSrc, /isKidsModeActive\(\)/);
});

test("book cards carry library availability wording, never buying", () => {
  for (const label of ["مجاني", "متاح لاشتراكك", "يحتاج اشتراكاً", "غير متاح للقراءة"]) {
    assert.ok(moduleSrc.includes(label), label);
  }
  assert.doesNotMatch(moduleSrc, /اشترِ الآن|أضف إلى السلة|data-buy/);
  assert.match(discovery, /availabilityBadge: true/);
});

test("new section titles exist in ar/en/tr phrases", () => {
  const titles = ["بودكاست من نفس الفئة", "كتب الدار من نفس الفئة", "برامج مشابهة", "حلقات وبرامج من نفس الفئة", "كتب من نفس الفئة"];
  for (const lang of ["ar", "en", "tr"]) {
    const phrases = JSON.parse(read(`www/locales/${lang}.json`)).phrases;
    for (const t of titles) assert.ok(phrases[t], `${lang}: ${t}`);
  }
});
