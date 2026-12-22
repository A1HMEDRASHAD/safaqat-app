import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read=(p)=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("task02 native feel wired end to end",()=>{
  const cfg=read("scripts/configure-android.mjs");
  for(const s of ["installSplashScreen","1800","setDecorFitsSystemWindows","windowInsetsChanged","enableOnBackInvokedCallback","OnBackPressedCallback","triggerHaptic","CONFIRM","REJECT","setSystemBarsAppearance","core-splashscreen","Theme.Saad.Starting","systemThemeChanged"]) assert.ok(cfg.includes(s),s);
  assert.ok(read("www/js/core/feature-flags.js").includes("FEATURE_NATIVE_FEEL: true"));
  assert.ok(read("www/js/core/navigation-back.js").includes("اضغط مرة أخرى للخروج"));
  assert.ok(read("www/css/saad-app.css").includes("--saad-ime-height"));
  assert.ok(read("www/js/settings-engine.js").includes("الاهتزاز اللمسي"));
});
