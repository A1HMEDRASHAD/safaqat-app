import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const cfg = fs.readFileSync(new URL("../scripts/configure-android.mjs", import.meta.url), "utf8");
const web = fs.readFileSync(new URL("../www/js/modules/biometric-privacy.js", import.meta.url), "utf8");
const deep = fs.readFileSync(new URL("../www/js/modules/deep-links-shortcuts.js", import.meta.url), "utf8");

test("task11 window coordinator never clashes with Task 3 shield", () => {
  assert.match(cfg, /SaadWindowSecurityController/);
  assert.match(cfg, /cloudBookShieldActive \|\| appLockScreenVisible/);
  assert.match(cfg, /setCloudBookShield\(activity, enabled\)/);
  // disabling shield keeps FLAG_SECURE while lock veil is visible
  assert.match(cfg, /expected=enabled \|\| SaadWindowSecurityController\.isAppLockScreenVisible\(\)/);
  assert.match(cfg, /setRecentsScreenshotEnabled\(!recentsPrivacyEnabled && !cloudBookShieldActive\)/);
});

test("task11 native biometric veil, no permanent lockout", () => {
  assert.match(cfg, /SaadBiometricLockManager/);
  assert.match(cfg, /androidx\.biometric:biometric:1\.1\.0/);
  assert.match(cfg, /DEVICE_CREDENTIAL/);
  assert.match(cfg, /biometricAutoDisabled/);
  assert.match(cfg, /elapsedRealtime/);
  assert.match(cfg, /suppressNextRelock/);
  assert.match(cfg, /keep class com\.safaqatkitabiya\.saad\.security/);
  // DEVICE_CREDENTIAL branch must not set a negative button
  const rBranch = cfg.slice(cfg.indexOf("Build.VERSION_CODES.R) {\n                    // DEVICE_CREDENTIAL"));
  assert.doesNotMatch(rBranch.slice(0, 300), /setNegativeButtonText/);
});

test("task11 web gate queues deep links until unlock", () => {
  assert.match(web, /gateAfterUnlock/);
  assert.match(web, /appUnlocked/);
  assert.match(deep, /SaadBiometricPrivacy\?\.isLocked/);
  assert.match(deep, /gateAfterUnlock\(\(\) => routeDeepLink/);
});
