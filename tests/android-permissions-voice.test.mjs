import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");

// Voice search crashed the APK: RECORD_AUDIO was never declared and the
// web path relied on WebView webkitSpeechRecognition. Native Android
// SpeechRecognizer + manifest declarations + request-on-use fix it.
test("android permissions declared and requested only on feature use", () => {
  const cfg = read("scripts/configure-android.mjs");
  for (const perm of [
    "android.permission.RECORD_AUDIO",
    "android.permission.MODIFY_AUDIO_SETTINGS",
    "android.permission.ACCESS_COARSE_LOCATION",
    "android.permission.ACCESS_FINE_LOCATION",
    "android.permission.POST_NOTIFICATIONS",
    "android.permission.USE_BIOMETRIC",
    "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
  ]) assert.ok(cfg.includes(`"${perm}"`), perm);
  assert.ok(cfg.includes("android.speech.RecognitionService"));
  assert.ok(cfg.includes('android.hardware.microphone')); assert.ok(cfg.includes('android:required="false"'));

  // Real native recognizer, permission asked on tap via Capacitor alias
  assert.match(cfg, /SpeechRecognizer\.createSpeechRecognizer/);
  assert.match(cfg, /requestPermissionForAlias\("microphone", call, "speechPermissionCallback"\)/);
  assert.match(cfg, /alias = "microphone"/);
  assert.match(cfg, /alias = "location"/);
  assert.match(cfg, /alias = "notifications"/);
  assert.match(cfg, /public void stopSpeechRecognition/);
  assert.doesNotMatch(cfg, /-dontwarn \*\*/);

  const app = read("www/js/app.js");
  // Native first in the APK, never WebView recognition there
  assert.match(app, /isNativeApp && typeof native\?\.startSpeechRecognition/);
  assert.match(app, /PERMISSION_DENIED/);
  assert.match(app, /stopSpeechRecognition/);

  const bridge = read("www/js/native-bridge.js");
  // No permission prompt at startup: init registers only if already granted
  const initBody = bridge.slice(bridge.indexOf("async init({ topic"));
  assert.doesNotMatch(initBody.slice(0, initBody.indexOf("async showLocal")), /requestPermissions\(\)/);
  assert.match(bridge, /registerPushIfGranted/);

  const podcast = read("www/js/podcast-engine.js");
  // Notifications permission is requested when the user enables the feature
  assert.match(podcast, /NotificationsBridge\.requestPermissions\(\)/);
});
