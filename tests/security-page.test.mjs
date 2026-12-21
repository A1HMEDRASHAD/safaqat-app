import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const totp=fs.readFileSync(new URL("../www/js/totp-ui.js",import.meta.url),"utf8");
const settings=fs.readFileSync(new URL("../www/js/settings-engine.js",import.meta.url),"utf8");
test("security is a full page with biometrics lock only there",()=>{
 assert.match(totp,/position:fixed;inset:0/); assert.doesNotMatch(totp,/max-height:92dvh/);
 assert.match(totp,/السمات الحيوية وقفل التطبيق/); assert.match(totp,/suggestBiometrics/);
 assert.match(totp,/لا يلزم بريد احتياطي/); assert.match(totp,/\/totp\/email\/send/);
 assert.doesNotMatch(settings,/sw-set-biometric/);
});
