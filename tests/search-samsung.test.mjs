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

console.log("saad samsung search OK");
