import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const fb = readFileSync(new URL("../www/js/firebase-config.js", import.meta.url), "utf8");
const settings = readFileSync(new URL("../www/js/settings-engine.js", import.meta.url), "utf8");

test("account deletion goes through bridge server-side, not client Firestore deletes", () => {
  assert.match(fb, /\/account\/delete/);
  assert.match(fb, /reauthenticateCurrentUser\(user, password\)/);
  assert.match(fb, /user\.getIdToken\(true\)/);
  assert.doesNotMatch(fb, /deleteQueryDocs|deleteDocsInBatches/);
  assert.doesNotMatch(settings, /اطلب الحذف من صفحة حذف الحساب على موقعنا\."/);
});

test("sensitive deletion requires biometrics when enabled, else password/Google", () => {
  assert.match(settings, /appBiometricLock && Biometrics\.hasCredential\("app"\)/);
  assert.match(settings, /Biometrics\.authenticate\("app", "تحقق ببصمتك أو وجهك لتأكيد حذف حسابك نهائياً"\)/);
  // البصمة قبل الحذف فعلياً في تدفق الإرسال
  const submit = settings.slice(settings.indexOf('form-delete-account")?.addEventListener'));
  assert.ok(submit.indexOf("Biometrics.authenticate") < submit.indexOf("deleteCurrentAccount"));
});
