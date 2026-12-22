import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../www/js/totp-ui.js", import.meta.url), "utf8");

test("remember-device is checked by default so the code is not asked hourly", () => {
  assert.match(src, /id="trem" checked/);
  assert.match(src, /تذكّر هذا الجهاز 30 يوماً/);
});

test("trusted session persists in localStorage, never only sessionStorage", () => {
  assert.match(src, /localStorage\.setItem\("sfq_totp_session",d\.session\)/);
  assert.doesNotMatch(src, /sessionStorage\.setItem\("sfq_totp_session"/);
  assert.match(src, /remember\?30\*24:12/);
});

test("trusted meta is bound to the account and revocable from security page", () => {
  assert.match(src, /sfq_totp_trusted/);
  assert.match(src, /t\.uid!==\(auth\.currentUser\?\.uid/);
  assert.match(src, /إلغاء ثقة هذا الجهاز/);
  assert.match(src, /clearSession\(\);err\("أُلغيت ثقة هذا الجهاز/);
});

test("logout and disable still clear the trusted session", () => {
  assert.ok((src.match(/clearSession\(\)/g) || []).length >= 4);
});

const bridge = readFileSync(new URL("../deploy-ready/safaqat-bridge-push-approve/push-approve.js", import.meta.url), "utf8");
const nativeBridge = readFileSync(new URL("../www/js/native-bridge.js", import.meta.url), "utf8");

test("new device can request trusted-device push approval, code stays as fallback", () => {
  assert.match(src, /اطلب موافقة جهازي الموثوق/);
  assert.match(src, /\/totp\/push-approve\/request/);
  assert.match(src, /\/totp\/push-approve\/status/);
  assert.match(src, /أدخل رمز تطبيق المصادقة/);
});

test("trusted device registers its FCM token and can approve or deny", () => {
  assert.match(src, /registerTrustedDevice/);
  assert.match(src, /\/totp\/push-approve\/register/);
  assert.match(src, /موافقة على الدخول/);
  assert.match(src, /saad:login-approve/);
  assert.match(nativeBridge, /getPushToken/);
  assert.match(nativeBridge, /data\.type === "login_approve"/);
});

test("bridge approval requires a trusted session and is single-use, short-lived", () => {
  assert.match(bridge, /TRUSTED_REQUIRED/);
  assert.match(bridge, /expiresAt: approveNow \+ 120000/);
  assert.match(bridge, /status = "consumed"/);
  assert.match(bridge, /sendFcmToToken/);
});
