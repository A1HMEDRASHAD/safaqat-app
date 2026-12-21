import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { routeSystemLocale, COMPLETED_LOCALES, SUPPORTED_LOCALES } from "../www/js/core/i18n-engine.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

test("system locale routing: ar/tr/es/fr/zh, else English", () => {
  assert.equal(routeSystemLocale("ar-YE"), "ar");
  assert.equal(routeSystemLocale("tr-TR"), "tr");
  assert.equal(routeSystemLocale("es-MX"), "es");
  assert.equal(routeSystemLocale("fr-FR"), "fr");
  assert.equal(routeSystemLocale("zh-Hans-CN"), "zh-CN");
  assert.equal(routeSystemLocale("de-DE"), "en");
  assert.equal(routeSystemLocale(""), "en");
  assert.deepEqual([...SUPPORTED_LOCALES], ["ar", "en", "tr", "es", "fr", "zh-CN"]);
  assert.deepEqual([...COMPLETED_LOCALES], ["ar", "en", "tr"], "step 2: ar+en+tr");
});

test("Android per-app language integration is real, in the generator", () => {
  const cfg = read("../scripts/configure-android.mjs");
  for (const needle of [
    "androidx.appcompat:appcompat:1.7.0",
    "AppCompatDelegate.setApplicationLocales",
    "LocaleListCompat.getEmptyLocaleList()",
    "Settings.ACTION_APP_LOCALE_SETTINGS",
    "getAppLocale", "setAppLocale", "openSystemAppLanguageSettings",
    "locales_config.xml", "android:localeConfig",
    "AppLocalesMetadataHolderService", "autoStoreLocales",
    '"values-ar"', '"values-en"', '"values-tr"', '"values-es"', '"values-fr"', '"values-zh-rCN"',
    'parts.add("locale")', 'parts.add("layoutDirection")',
    '"localeChanged"',
  ]) assert.ok(cfg.includes(needle), needle);
  for (const loc of ["ar", "en", "tr", "es", "fr", "zh-CN"])
    assert.ok(cfg.includes(`<locale android:name="${loc}" />`), loc);
});

test("core bridge exposes locale methods and health leak scan", () => {
  const bridge = read("../www/js/core/native-bridge.js");
  for (const needle of ["getAppLocale", "setAppLocale", "openSystemAppLanguageSettings", "SaadI18nEngine"])
    assert.ok(bridge.includes(needle), needle);
  const bus = read("../www/js/core/event-bus.js");
  assert.ok(bus.includes('LOCALE_CHANGED: "locale:changed"'));
  const engine = read("../www/js/core/i18n-engine.js");
  for (const needle of ["LOCALE_CHANGED", "syncFromNative", "navigator.language", "is-rtl", "is-ltr"])
    assert.ok(engine.includes(needle), needle);
});

test("zero-leak: section titles, ratings, taxonomy, no mixed Arabic", () => {
  const ar = JSON.parse(read("../www/locales/ar.json"));
  const en = JSON.parse(read("../www/locales/en.json"));
  const map = {};
  for (const [k, v] of Object.entries(ar.phrases)) map[v] = en.phrases[k];
  for (const phrase of ["كتّاب الدار", "قيّم هذا الكتاب", "عدّل تقييمك للكتاب",
    "مكتبتي المعزولة", "الروايات", "الشعر والخواطر", "أدب الأطفال", "15 – 45 د"])
    assert.ok(map[phrase] && !/[\u0600-\u06FF]/.test(map[phrase]), phrase);
  const verify = read("../scripts/verify-i18n.js");
  assert.ok(verify.includes("function jsStrings"), "real tokenizer sweep");
  const i18n = read("../www/js/i18n.js");
  assert.ok(i18n.includes('s=s.replace(/\\s+/g," ")'), "multi-line phrase matching");
  for (const f of ["assistant.js", "author-portal.js", "discovery-engine.js",
    "library-engine.js", "podcast-engine.js", "settings-engine.js", "app.js"]) {
    const src = read("../www/js/" + f);
    assert.ok(!/DateTimeFormat\("ar-EG"|NumberFormat\("ar-EG"\)|toLocale\w*\("ar/.test(src), f + " locale-aware dates");
  }
});

test("glass dock, glass red capsules, reading-missing pill fits", () => {
  const css = read("../www/css/saad-redesign.css");
  assert.ok(css.includes("blur(30px) saturate(1.7)"), "frosted dock");
  assert.ok(css.includes("rgba(217,79,103,.84)"), "glass red capsules");
  assert.ok(css.includes(".stat-pill.reading-missing-pill"), "pill class");
  assert.ok(css.includes("text-wrap:balance"), "balanced two-line wrap");
  const discovery = read("../www/js/discovery-engine.js");
  assert.equal((discovery.match(/reading-missing-pill/g) || []).length, 4);
});

test("Turkish step 2: complete, zero leak, picker + runtime", () => {
  const ar = JSON.parse(read("../www/locales/ar.json"));
  const tr = JSON.parse(read("../www/locales/tr.json"));
  assert.equal(Object.keys(tr.phrases).length, Object.keys(ar.phrases).length);
  assert.equal(Object.keys(tr.named).length, Object.keys(ar.named).length);
  for (const v of [...Object.values(tr.phrases), ...Object.values(tr.named)])
    assert.ok(v.trim() && (!/[\u0600-\u06FF]/.test(v) || v.trim() === "العربية"), v);
  const map = {};
  for (const [k, v] of Object.entries(ar.phrases)) map[v] = tr.phrases[k];
  for (const phrase of ["كتّاب الدار", "قيّم هذا الكتاب", "مكتبتي المعزولة",
    "الروايات", "الشعر والخواطر", "أدب الأطفال"])
    assert.ok(map[phrase] && !/[\u0600-\u06FF]/.test(map[phrase]), phrase);
  const i18n = read("../www/js/i18n.js");
  assert.ok(i18n.includes('COMPLETED=["ar","en","tr"]'));
  assert.ok(i18n.includes('code:"tr",label:"Türkçe"'));
  assert.ok(i18n.includes("SAAD_LOCALE_TR"));
  const runtime = read("../www/js/locales-en.js");
  assert.ok(runtime.includes("window.SAAD_LOCALE_TR="));
  const verify = read("../scripts/verify-i18n.js");
  assert.ok(verify.includes('COMPLETED = ["en", "tr"]'));
});
