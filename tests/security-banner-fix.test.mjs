import test from "node:test";import assert from "node:assert";import fs from "node:fs";
const totp=fs.readFileSync(new URL("../www/js/totp-ui.js",import.meta.url),"utf8");
const css=fs.readFileSync(new URL("../www/css/smart-banner.css",import.meta.url),"utf8");
const entry=fs.readFileSync(new URL("../www/js/settings-engine.js",import.meta.url),"utf8");
test("security in account settings, no floating capsule",()=>{assert.ok(!totp.includes("saad-security-fab"));assert.ok(!/position:fixed;inset-inline-end:14px;bottom:92px/.test(totp));assert.ok(entry.includes("الإعدادات والأمان"));assert.ok(totp.includes("data-open-security")||entry.includes("SaadSecurityPanel"));});
test("totp copy + open + suggested apps, no native dialogs",()=>{assert.ok(totp.includes("نسخ المفتاح"));assert.ok(totp.includes("navigator.clipboard"));assert.ok(totp.includes("فتح في تطبيق المصادقة"));assert.ok(totp.includes("galaxystore.samsung.com"));assert.ok(totp.includes("play.google.com"));assert.ok(totp.includes("apps.apple.com"));assert.ok(!/\b(alert|prompt|confirm)\(/.test(totp));});
test("banner icons fit, no clipping",()=>{assert.ok(css.includes("banner-fit-guard"));assert.ok(css.includes("place-items:center"));assert.ok(css.includes("min-width:0"));});
