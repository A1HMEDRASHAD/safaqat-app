import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const settings = readFileSync(new URL("../www/js/settings-engine.js", import.meta.url), "utf8");
const firebase = readFileSync(new URL("../www/js/firebase-config.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../www/css/saad-app.css", import.meta.url), "utf8");

test("family PIN uses built-in dialer everywhere", () => {
  for (const id of ["input-verify-pin", "fp-pin", "input-pin-reset"]) assert.match(settings, new RegExp(`pinPadHtml\\("${id}"`));
  assert.match(settings, /data-pin-key/);
  assert.match(settings, /data-pin-back/);
  assert.doesNotMatch(settings, /id="input-verify-pin"[\s\S]{0,200}inputmode="numeric"/);
  assert.match(css, /\.saad-pinpad-grid/);
});

test("forgot PIN requires owner re-auth or biometric, no bypass", () => {
  assert.match(settings, /نسيت الرمز؟/);
  assert.match(settings, /reauthenticateAccountOwner/);
  assert.match(settings, /Biometrics\.authenticate\("app"/);
  assert.match(firebase, /export async function reauthenticateAccountOwner/);
  assert.match(firebase, /reauthenticateCurrentUser\(user, password, "pin-reset"\)/);
  assert.match(settings, /ملف ضيف بلا حساب مالك، فلا توجد استعادة آمنة/);
  assert.match(settings, /clearPinLockState\(targetProfile\.id\)/);
});
