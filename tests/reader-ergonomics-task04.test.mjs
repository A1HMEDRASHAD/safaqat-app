import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("task04 ergonomics: native, cloud shield untouched, podcast guard", () => {
  const native = read("scripts/configure-android.mjs");
  for (const m of ["setKeepScreenOn","setVolumeKeyNavigation","setReaderBrightness",
    "getReaderBrightness","setImmersiveMode","getDisplayMetrics","getReaderErgonomicsStatus",
    "dispatchKeyEvent","KEYCODE_VOLUME_DOWN","onMultiWindowModeChanged","resizeableActivity",
    "BRIGHTNESS_OVERRIDE_NONE","BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE"])
    assert.ok(native.includes(m), m);
  assert.ok(native.includes("Math.max(0.02"), "brightness floor");
  // ergonomics release must not clear FLAG_SECURE
  const rel = native.slice(native.indexOf("releaseErgonomicsOnPause"), native.indexOf("applyErgonomicsOnResume"));
  assert.ok(!rel.includes("FLAG_SECURE"));
  const mod = read("www/js/modules/reader-ergonomics.js");
  assert.ok(mod.includes("podcastPlaying") && mod.includes("saad_reader_ergonomics_v1"));
  assert.ok(mod.includes("تجربة القراءة"));
  const flags = read("www/js/core/feature-flags.js");
  assert.ok(flags.includes("task04: true") && flags.includes("FEATURE_READER_ERGONOMICS: true"));
  const reader = read("www/js/reader-engine.js");
  assert.ok(reader.includes("ReaderErgonomics.sectionHtml"));
  assert.ok(reader.includes("ReaderErgonomics.setBarsVisible(false)"));
});
