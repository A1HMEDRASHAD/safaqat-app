import assert from "node:assert/strict";
import fs from "node:fs";
const settings = fs.readFileSync(new URL("../www/js/settings-engine.js", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../www/css/saad-redesign.css", import.meta.url), "utf8");
const html = fs.readFileSync(new URL("../www/index.html", import.meta.url), "utf8");
// الوضعيات الحية أزيلت إعداداً ومنطقاً، والمحادثة باقية بصورة ثابتة
assert.ok(!settings.includes("الوضعيات الحية"));
// كبسولة الاشتراك: نص أصغر ومساحة حواف
assert.match(css, /#btn-acct-subscription\{font-size:clamp\(\.7rem,3\.2vw,\.82rem\);padding-inline:18px/);
assert.ok(html.includes("20261221subpill1"));
console.log("no-live-poses-sub-pill ok");
