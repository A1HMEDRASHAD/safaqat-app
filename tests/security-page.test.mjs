import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const totp=fs.readFileSync(new URL("../www/js/totp-ui.js",import.meta.url),"utf8");
const settings=fs.readFileSync(new URL("../www/js/settings-engine.js",import.meta.url),"utf8");
const app=fs.readFileSync(new URL("../www/js/app.js",import.meta.url),"utf8");
test("security is a native app page (#security), not an overlay",()=>{
 assert.match(app,/page === "security"/); assert.match(app,/SaadSecurityPage\(container\)/);
 assert.match(totp,/data-security-page/); assert.match(totp,/mountPage/);
 assert.doesNotMatch(totp,/const o=overlay\(`\$\{head\("الإعدادات والأمان"\)\}/);
 assert.match(totp,/السمات الحيوية وقفل التطبيق/); assert.match(totp,/suggestBiometrics/);
 assert.match(totp,/لا يلزم بريد احتياطي/); assert.match(totp,/\/totp\/email\/send/);
 assert.doesNotMatch(settings,/sw-set-biometric/);
 // full-width action under each section title, theme tokens for light/dark
 assert.match(totp,/width:100%;box-sizing:border-box/); assert.match(totp,/var\(--sfq-surface/);
 assert.match(totp,/var\(--sfq-ink/); assert.doesNotMatch(totp,/style="\$\{ghost\};width:auto/);
});
