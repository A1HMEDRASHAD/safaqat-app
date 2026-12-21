import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const read=(p)=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("settings grouped into categories, stats top, devices under security",()=>{
 const s=read("www/js/settings-engine.js");
 for(const t of ["organizeSettingsCategories","إعدادات المساعد","الملفات العائلية","تسجيل الدخول والأمان","المظهر واللغة","عناوين الشحن","مساحة الجهاز والتنزيلات","الدعم والتحديثات والمشاركة","عن الدار والسياسات","set-assistant-slot","set-lang-slot","btn-set-security-panel","account.after(stats)"]) assert.ok(s.includes(t),t);
 assert.ok(read("www/js/assistant.js").includes("set-assistant-slot"));
 assert.ok(read("www/js/totp-ui.js").includes("window.SaadSecurityPanel"));
 const i=read("www/js/i18n.js"); assert.ok(i.includes("set-lang-slot")&&i.includes("saad-lang-capsules")&&!i.includes("saad-lang-select"));
 assert.ok(read("www/css/saad-redesign.css").includes(".set-cat-panel[hidden]"));
});
test("profile-scoped permissions: kids/member only own settings, owner account/security",()=>{
 const s=read("www/js/settings-engine.js");
 for(const t of ["isMainProfile","profileRole","kids ? new Set","member","للمالك الرئيسي","data-edit-profile","btn-add-family-profile"]) assert.ok(s.includes(t),t);
 assert.ok(read("www/js/assistant.js").includes("data-profile-role"));
 assert.ok(read("www/js/totp-ui.js").includes("saad_profile_role"));
});
