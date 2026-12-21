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
  assert.deepEqual([...COMPLETED_LOCALES], ["ar", "en"], "step 1 only");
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
