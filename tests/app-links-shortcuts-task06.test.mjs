import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
test("task06 app links + shortcuts, task05 files untouched", () => {
  const native = read("scripts/configure-android.mjs");
  for (const m of ["consumePendingDeepLink","setDynamicShortcuts","clearDynamicShortcuts",
    "getShortcutsDiagnostics","ShortcutManagerCompat","ShortcutInfoCompat","IconCompat",
    "ic_shortcut_continue_book","ic_shortcut_continue_podcast","ic_shortcut_library",
    "ic_shortcut_open_local","shortcuts.xml","android.app.shortcuts","saad_shortcut_uri",
    "shortcut_library","shortcut_import_local","values-ar","values-tr",
    'autoVerify',"queueDeepLink","deepLinkReceived"])
    assert.ok(native.includes(m), m);
  // file intents still first-class, deep link only for non-file schemes
  assert.ok(native.includes('"content".equals(lowerScheme)'));
  assert.ok(native.includes("SAAD_TASK05_GATEWAYS"));
  const mod = read("www/js/modules/deep-links-shortcuts.js");
  for (const m of ["parseDeepLink","routeDeepLink","buildDynamicShortcuts",
    "dynamic_continue_reading","dynamic_continue_podcast","LOCALE_CHANGED",
    "clearCloudShortcut","import-local","continue-reading","continue-podcast"])
    assert.ok(mod.includes(m), m);
  assert.ok(mod.includes("ctxRef?.openReader"), "cloud book via reader (shield engages)");
  const bridge = read("www/js/native-bridge.js");
  assert.ok(bridge.includes('first === "continue-reading"'));
  assert.ok(bridge.includes('first === "search"'));
  const flags = read("www/js/core/feature-flags.js");
  assert.ok(flags.includes("task06: true") && flags.includes("FEATURE_APP_LINKS_SHORTCUTS: true"));
  const asset = JSON.parse(read("docs/well-known-assetlinks.json"));
  assert.equal(asset[0].target.package_name, "com.safaqatkitabiya.saad");
  assert.ok(asset[0].target.sha256_cert_fingerprints.length >= 1);
});
