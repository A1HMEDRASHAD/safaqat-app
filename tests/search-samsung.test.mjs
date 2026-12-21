import assert from "node:assert/strict";
import fs from "node:fs";
import { normalizeSearchText, rankSearchItems } from "../www/js/search-engine.js";

const html = fs.readFileSync(new URL("../www/index.html", import.meta.url), "utf8");
const js = fs.readFileSync(new URL("../www/js/app.js", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../www/css/saad-redesign.css", import.meta.url), "utf8");

// تجربة سامسونج: شريط سفلي عائم بميكروفون وخيارات، فلاتر زمن/نوع، ضبط بحث
for (const id of ["btn-search-voice", "btn-search-options", "btn-search-settings", "search-settings-sheet", "search-setting-recents", "search-setting-trending"]) {
  assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
}
for (const t of ["all", "today", "week", "month"]) {
  assert.ok(html.includes(`data-search-time="${t}"`), `missing time filter ${t}`);
}
assert.ok(html.includes("search-bottom-bar") && html.includes("الكتابة بالصوت") && html.includes("ضبط البحث"));
assert.ok(html.includes("إظهار عمليات البحث الأخيرة") && html.includes("إظهار الأكثر بحثاً عنها"));
// أدواتنا باقية: تصفح سريع ووسوم ونسخ رابط وإعادة ضبط وترتيب وفئات
for (const keep of ["btn-search-share", "btn-search-reset", "btn-search-sort", "btn-search-free", "btn-search-offline"]) {
  assert.ok(html.includes(`id="${keep}"`), `kept tool #${keep}`);
}
assert.ok(js.includes("تصفّح سريع") && js.includes("وسوم رائجة") && js.includes("عمليات بحث أخيرة"));
assert.ok(js.includes("SpeechRecognition") && js.includes("saad-search-settings") && js.includes("visualViewport"));
assert.ok(js.includes("dateMs") && js.includes('searchState.time'));
assert.match(css, /search-bottom-bar\{position:fixed/);
assert.match(css, /\.search-settings-sheet\{position:fixed/);
assert.match(css, /\.search-switch:checked/);

// بحث عميق: همزات وتشكيل وأرقام عربية وخطأ إملائي ومطابقة جزئية
assert.equal(normalizeSearchText("الإستِخْبارات ٣"), "الاستخبارات 3");
const pool = [
  { title: "يمنستان", subtitle: "أحمد رشاد", keywords: "رواية اليمن تعز" },
  { title: "تشيكارا", subtitle: "راوي الشمال", keywords: "رواية" }
];
assert.equal(rankSearchItems(pool, "يمنستن احمد")[0].item.title, "يمنستان");
assert.equal(rankSearchItems(pool, "تشيكارا مجهول")[0].item.title, "تشيكارا");
assert.equal(rankSearchItems(pool, "تعز")[0].item.title, "يمنستان");

// حارس: البحث يُنقل داخل app-view داخل app-shell، فلا تخفِ الهيكل في صفحة البحث
assert.ok(!/body\.is-search-page \.app-shell\{display:none/.test(css), "app-shell must not be hidden on search page");
assert.match(css, /body\.is-search-page \.app-shell\{padding-bottom:0/);


// الصوت الذكي: سجل لغات قابل للتوسع، كشف تلقائي، بدائل، إيقاف/استكمال، بلا تيار ميكروفون منافس
for (const keep of ["SAAD_VOICE_LANGUAGES", "detectVoiceLanguage", "voiceLangChain", "search-voice-lang-row",
  "interimResults = true", "continuous = true", "maxAlternatives = 3", "processLocally",
  "language-not-supported", "not-allowed", "audio-capture", "startSpeechRecognition", "saad-voice-lang"]) {
  assert.ok(js.includes(keep) || html.includes(keep), `voice feature ${keep}`);
}
assert.ok(!js.includes("getUserMedia"), "voice meter must not compete with recognition for the mic");
assert.ok(html.includes('id="search-voice-lang-row"') && html.includes("لغة الكتابة بالصوت"));
// ترتيب الصفحة: النتائج أولاً، الفلاتر تحت، والسجل آخر لوحة الفراغ
assert.ok(html.indexOf('id="smart-global-results"') < html.indexOf('class="search-tools"'), "results before filters");
assert.ok(js.indexOf('aria-label="وسوم رائجة"') < js.indexOf('aria-label="عمليات بحث أخيرة"', js.indexOf('aria-label="وسوم رائجة"')), "history last");
// زجاج شفاف: كبسولات وشريط عائم بلا شريط خلفه
assert.match(css, /\.search-bottom-bar \.search-field-shell\{background:rgba\(36,26,30,\.32\)!important;backdrop-filter:blur\(28px\)/);
assert.match(css, /search-bottom-bar::before,body\.is-search-page \.search-page \.search-bar-row\.search-bottom-bar::after\{content:none!important/);
assert.match(css, /\.search-voice-lang-chip\.is-active\{background:rgba\(163,36,58,\.90\)!important/);

console.log("saad samsung search OK");

// بحث جالكسي الذكي: توقف=آخر النتائج، كتابة=النتائج فقط، بلا فراغ تحت الشريط
for (const keep of ["saad-last-search", "getSaadLastSearchQuery", "saveSaadLastSearchQuery",
  "showingLastResults", "آخر نتائج بحث", "is-typing", "btn-search-filters-toggle", "tools-open"]) {
  assert.ok(js.includes(keep) || html.includes(keep), `galaxy search ${keep}`);
}
assert.match(css, /\.search-page\.is-typing:not\(\.tools-open\) \.search-tools\{display:none!important\}/);
assert.match(css, /body\.is-search-page \.search-page\{box-sizing:border-box;min-height:100dvh;padding-bottom:calc\(82px/);
assert.match(css, /body\.is-search-page \.search-page-card\{min-height:0\}/);
assert.ok(js.includes('document.activeElement === els.searchInput'), "kb lift resets when keyboard closed");
console.log("saad galaxy search OK");
// حارس الكبسولة العائمة: قاعدة الشريط العلوي القديمة أعلى خصوصية، فلا تشمل الكبسولة
assert.ok(!/html\[data-sfq-surface="saad"\] body\.is-search-page \.search-page \.search-bar-row \{/.test(css), "sticky top-bar rule must exclude floating capsule");
assert.match(css, /html\[data-sfq-surface="saad"\] body\.is-search-page \.search-page \.search-bar-row\.search-bottom-bar\{position:fixed!important/);
assert.match(css, /search-bottom-bar\{[^}]*padding:0!important[^}]*background:transparent!important[^}]*border:0!important/);
// حارس عمق البودكاست العالمي ومسافة بطاقات الاقتراح
const podEngine = fs.readFileSync(new URL("../www/js/podcast-engine.js", import.meta.url), "utf8");
assert.ok(podEngine.includes("searchGlobal: searchGlobalPodcasts") && podEngine.includes('entity: "podcastEpisode"'), "global podcast shows+episodes search exported");
assert.ok(js.includes("globalPodSectionHtml") && js.includes("data-global-sub") && js.includes("data-global-play"), "full global podcast cards in search");
assert.match(css, /\.search-page \.ss-terms\{gap:6px\}/);
// حارس البحث الشامل وإصلاح تجميع الجسر الأصلي
assert.ok(js.includes("بحث شامل: أي شيء في التطبيق أو في صفقات كتابية كلها") && js.includes("Store.bundles") && js.includes("Store.packages"), "search covers app sections, categories, tags, bundles, packages");
const configure = fs.readFileSync(new URL("../scripts/configure-android.mjs", import.meta.url), "utf8");
const pluginTpl = configure.slice(configure.indexOf("function writeSaadNativePlugin"));
assert.ok(pluginTpl.includes("import android.content.pm.PackageInfo;") && pluginTpl.includes("import android.content.res.Configuration;"), "native bridge imports present (4 compile errors fixed)");
