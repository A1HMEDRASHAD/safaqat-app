import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
test("task08 Android Auto + Cast podcast only, no-GMS safe, prior tasks intact", () => {
  const native = read("scripts/configure-android.mjs");
  for (const m of ["extends MediaLibraryService","MediaLibrarySession.Builder","onGetLibraryRoot",
    "onGetChildren","onGetItem","onAddMediaItems","onPlaybackResumption","automotive_app_desc",
    "com.google.android.gms.car.application","androidx.media3.session.MediaLibraryService",
    "saad_continue","saad_latest","saad_shows","MEDIA_TYPE_PODCAST_EPISODE",
    "SaadCast","SaadCastOptionsProvider","GoogleApiAvailability","isGooglePlayServicesAvailable",
    "OPTIONS_PROVIDER_CLASS_NAME","play-services-cast-framework","mediarouter:1.7.0",
    "podcastSyncAutoCatalog","podcastCastStatus","podcastCastRoutes","podcastCastSelectRoute",
    "podcastCastDisconnect","castStateChanged","values-ar","values-tr","saad_auto_continue",
    // Task 7 preserved
    "AUDIO_CONTENT_TYPE_SPEECH","setHandleAudioBecomingNoisy(true)","applySleepTimer",
    "saad_podcast_playback","podcastLoadAndPlay"])
    assert.ok(native.includes(m), m);
  // cloud books never enter Auto/Cast catalogs
  assert.ok(!native.includes("saad_cloud_offline") || native.includes("saad_downloaded"), "cloud offline isolated, auto downloaded tab podcast only");
  const mod = read("www/js/modules/auto-cast.js");
  for (const m of ["syncAutoCatalog","openCastPicker","revealCastButton","FEATURE_ANDROID_AUTO_CAST",
    "available","needsInternet","__SAAD_AUTO_CAST__"])
    assert.ok(mod.includes(m), m);
  assert.ok(!mod.includes("safaqat_cloud"));
  const engine = read("www/js/modules/native-podcast-engine.js");
  assert.ok(engine.includes("syncAutoCatalog([episode])"));
  assert.ok(engine.includes("castStateChanged"));
  const ui = read("www/js/podcast-engine.js");
  assert.ok(ui.includes('id="btn-ep-cast"') && ui.includes("hidden"), "cast pill hidden until available");
  const flags = read("www/js/core/feature-flags.js");
  assert.ok(flags.includes("task08: true") && flags.includes("FEATURE_ANDROID_AUTO_CAST: true"));
  for (const loc of ["ar","en","tr"]) {
    const d = JSON.parse(read(`www/locales/${loc}.json`));
    assert.equal(Object.keys(d.phrases).length, 3725, loc);
    assert.ok(d.phrases["بث إلى جهاز"], loc);
  }
});
