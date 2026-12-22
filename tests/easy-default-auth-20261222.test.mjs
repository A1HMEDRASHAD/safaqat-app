import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../www/js/totp-ui.js", import.meta.url), "utf8");
test("default is easy: gate fails open unless user enabled 2FA", () => {
  assert.match(src, /if\(!known2fa\(\)\)return true/);
  assert.match(src, /setKnown2fa\(!!s\.enabled\)/);
  assert.match(src, /if\(!s\.enabled\|\|s\.verified\)return true/);
});
test("no biometric nagging by default", () => {
  assert.doesNotMatch(src, /bs-yes|فعّل السمات الحيوية<\/b>/);
  assert.match(src, /async function suggestBiometrics\(\)\{\}/);
});
test("one-tap cancel all extra verification, freely", () => {
  assert.match(src, /se-easy/);
  assert.match(src, /confirmDisable:true/);
  assert.match(src, /الوضع الافتراضي: دخول سهل/);
  assert.match(src, /setKnown2fa\(false\)/);
});
