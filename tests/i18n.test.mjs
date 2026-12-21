import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const wwwI18n = read("../www/js/i18n.js");
const landingI18n = read("../landing/i18n.js");
const wwwAssistant = read("../www/js/assistant.js");
const landingAssistant = read("../landing/assistant.js");
const landingHtml = read("../landing/index.html");
const wwwHtml = read("../www/index.html");

function entries(src) {
  const m = src.match(/var ENTRIES=(\[.*?\]);\nvar DICT/s);
  assert.ok(m, "ENTRIES present");
  return JSON.parse(m[1]);
}

test("step 1 dictionaries: locales ar/en complete, zero Arabic in English", () => {
  const ar = JSON.parse(read("../www/locales/ar.json"));
  const en = JSON.parse(read("../www/locales/en.json"));
  const arKeys = [...Object.keys(ar.named), ...Object.keys(ar.phrases)];
  const enKeys = [...Object.keys(en.named), ...Object.keys(en.phrases)];
  assert.deepEqual(enKeys.sort(), arKeys.sort(), "identical key sets");
  assert.ok(Object.keys(ar.phrases).length >= 3000, "full UI sweep");
  for (const table of [en.named, en.phrases])
    for (const [k, v] of Object.entries(table)) {
      assert.ok(String(v).trim(), `empty ${k}`);
      assert.ok(!/[\u0600-\u06FF]/.test(v), `Arabic leak ${k}: ${v}`);
    }
  const byArabic = Object.fromEntries(Object.entries(ar.phrases).map(([k, v]) => [v, en.phrases[k]]));
  assert.equal(byArabic["مكتبتي"], "My Library");
  assert.equal(en.named["settings.language"], "Interface language");
  const landing = entries(landingI18n);
  assert.ok(landing.length >= 250, `landing dict ${landing.length}`);
});

test("engine: text+attrs, longest phrase, dir/lang, Intl, reader content exempt", () => {
  for (const src of [wwwI18n, landingI18n]) {
    for (const needle of [
      '"placeholder","title","aria-label","alt"',
      "b.length-a.length", // longest-phrase-first
      'l==="ar"?"rtl":"ltr"',
      "Intl.NumberFormat", "Intl.DateTimeFormat",
      "formatNumber", "formatDate", "formatCurrency",
      ".reader-pages-host", ".dir-auto", "#sa-quote-inline", ".sa-bubble",
      "saad-lang", "saad:langchange",
    ]) assert.ok(src.includes(needle), needle);
  }
  // step 1: system mode, completed languages only, leak scan, data-i18n keys
  for (const needle of ["saad-lang-mode", 'COMPLETED=["ar","en","tr"]', "leakScan",
    "data-i18n-placeholder", "data-i18n-aria", "is-rtl", "is-ltr",
    "تلقائي (لغة الجهاز)", "settings.language_android"])
    assert.ok(wwwI18n.includes(needle), needle);
  assert.ok(wwwI18n.includes('location.hash.indexOf("settings")'), "SAAD switcher in settings");
  assert.ok(landingI18n.includes(".header-actions"), "landing switcher in header");
  assert.ok(landingHtml.includes("i18n.js"), "landing loads i18n");
});

function loadI18n(langValue) {
  const sandbox = {
    console, Intl, WeakMap, Map, Set, Object, Array, JSON, RegExp, String, Number, Date, CustomEvent: class {},
    localStorage: { getItem: (k) => (k === "saad-lang-mode" ? langValue : null), setItem() {} },
    navigator: { language: "ar-EG" },
    SAAD_LOCALE_EN: JSON.parse(read("../www/js/locales-en.js").match(/window\.SAAD_LOCALE_EN=(\{.*?\});\nwindow\.SAAD_LOCALE_/s)[1]),
    SAAD_LOCALE_TR: JSON.parse(read("../www/js/locales-en.js").match(/window\.SAAD_LOCALE_TR=(\{.*?\});\nwindow\.SAAD_LOCALE_NAMED=/s)[1]),
    SAAD_LOCALE_NAMED: { ar: { "settings.language": "لغة الواجهة" }, en: { "settings.language": "Interface language" }, tr: { "settings.language": "Arayüz dili" } },
    document: {
      readyState: "loading", title: "", body: null, documentElement: {},
      addEventListener() {}, createTreeWalker() { return { nextNode: () => null }; },
    },
    MutationObserver: class { observe() {} },
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    requestAnimationFrame: (fn) => fn(),
    location: { hash: "" },
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = () => {};
  vm.runInNewContext(wwwI18n, sandbox);
  return sandbox.SaadI18n;
}

test("translateString: exact, longest substring, boundaries, Intl helpers", () => {
  const en = loadI18n("en");
  assert.equal(en.lang(), "en");
  assert.equal(en.t("مكتبتي"), "My Library");
  // longest phrase wins over the short حفظ inside it
  assert.equal(en.t("حفظ للقراءة بدون إنترنت"), "Save for offline reading");
  // substring inside a composite UI string
  assert.equal(en.t("ابحث عن كتاب أو مؤلف"), "Search for a book or author");
  const tr = loadI18n("tr");
  assert.equal(tr.lang(), "tr");
  assert.equal(tr.locale(), "tr-TR");
  assert.equal(tr.t("settings.language"), "Arayüz dili");
  assert.ok(!/[\u0600-\u06FF]/.test(tr.t("حفظ للقراءة بدون إنترنت")));
  assert.ok(!/[\u0600-\u06FF]/.test(tr.t("مكتبتي المعزولة")));
  assert.ok(en.t("عدد الصفحات: 120").startsWith("Number of pages"));
  // Arabic-letter boundary: no partial corruption of an unknown longer word
  assert.equal(en.t("البحثية"), "البحثية");
  assert.equal(en.formatNumber(1234), "1,234");
  assert.ok(en.formatDate(new Date(2026, 0, 2)).includes("2026"));
  // Turkish is step 2: not selectable yet, system routing falls back to English
  const sys = loadI18n("system");
  assert.equal(sys.lang(), "ar", "Arabic device -> Arabic");
  assert.equal(en.t("settings.language"), "Interface language");
  const ar = loadI18n("ar");
  assert.equal(ar.t("الإعدادات"), "الإعدادات");
});

test("assistant requests carry language; local fallback/greeting/status localized", () => {
  for (const src of [wwwAssistant, landingAssistant]) {
    assert.ok(src.includes("language: uiLang()"), "language field sent");
    assert.ok(src.includes("لغة الرد: "), "reply-language context");
    assert.ok(src.includes("localReplyL(text)"), "localized local fallback");
    assert.ok(src.includes("quickPrompt(QUICK"), "localized quick prompts");
    assert.ok(src.includes("Welcome to Safaqat Kitabiya! I'm Mai"), "localized greeting");
    assert.ok(src.includes("window.SaadI18n"), "reads SaadI18n.lang()");
  }
});

test("smart quotes: textEn/textTr, Arabic fallback label, cache, refresh, taste, no repeats", () => {
  for (const src of [wwwAssistant, landingAssistant]) {
    for (const needle of [
      "textEn", "textTr", "authorEn", "authorTr",
      '"/catalog/quotes.json?lang="',
      "saad_quotes_cache_v1", // offline cache
      "QUOTES_REFRESH_MS", // periodic refresh
      '"online"', // refresh on reconnect
      "quoteSeen", // no repeats until cycle ends
      "tasteTerms", "favoriteIds", "readingProgress", // on-device taste
      "quoteScore", "rankedQuotes", "buildQuoteQueue",
      "90000 + Math.floor(Math.random() * 150000)", // random rotation period
      '"Arabic"', '"Arapça"', // subtle fallback label
      "likeCurrent",
    ]) assert.ok(src.includes(needle), needle);
    // taste data must never be sent to the AI endpoint
    const body = src.match(/body: JSON\.stringify\(\{[^}]*\}\)/)[0];
    assert.ok(!/taste|quoteLiked|quoteSeen/.test(body), "taste stays on-device");
  }
});

test("language picker: custom dropdown capsule, no native select/popup", () => {
  for (const src of [wwwI18n, landingI18n]) {
    assert.ok(!src.includes("<select"), "no native <select>");
    assert.ok(!src.includes('createElement("select")'), "no created select");
    for (const needle of [
      "saad-lang-picker", "saad-lang-btn", "saad-lang-list", "saad-lang-option",
      'aria-haspopup","listbox"', 'role","listbox"', 'role","option"', "aria-selected",
      "saad-lang-check", "✓", "العربية", "English",
      '"Escape"', '"ArrowDown"', '"ArrowUp"', '"Home"', '"End"', '"pointerdown"',
      "buildLangPicker", "syncLangPicker",
    ]) assert.ok(src.includes(needle), needle);
  }
  // SAAD: label above a full-width capsule; settings rows never squeeze text vertically
  assert.ok(landingI18n.includes("Türkçe"), "landing keeps Turkish");
  assert.ok(wwwI18n.includes("buildLangPicker(true)"), "full-width settings capsule");
  assert.ok(wwwI18n.includes("saad-lang-head"), "label head above capsule");
  assert.ok(wwwI18n.includes(".settings-row{flex-wrap:wrap"), "rows wrap instead of squeezing");
  assert.ok(wwwI18n.includes("writing-mode:horizontal-tb"), "no vertical text");
  assert.ok(landingI18n.includes("buildLangPicker(false)"), "landing header capsule");
});

test("merge onto latest main: remote expansion preserved", () => {
  for (const src of [wwwAssistant, landingAssistant]) {
    for (const needle of ["var ranked = rankedQuotes(); var item", "maintenanceActive", "maintenanceHtml", "countdownText",
      "AI_QUOTA", "buyFound", "sa-composer-note"]) assert.ok(src.includes(needle), needle);
  }
  for (const needle of ["sa-chat-sidebar", "sa-sidebar-new", "sa-history-current"])
    assert.ok(landingAssistant.includes(needle), needle);
  assert.ok(wwwHtml.includes("locales-en.js?v=20261221tr1"), "www locale dictionary");
  assert.ok(wwwHtml.includes("i18n.js?v=20261221tr1"), "www i18n step1");
  assert.ok(wwwHtml.includes("smart-banner"), "remote smart-banner kept (www)");
  assert.ok(landingHtml.includes("smart-banner"), "remote smart-banner kept (landing)");
  assert.ok(landingHtml.includes("app.js?v=20261221deep1"), "remote landing app kept");
});
