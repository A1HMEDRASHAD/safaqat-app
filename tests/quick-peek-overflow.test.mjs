import { readFileSync } from "node:fs";
import assert from "node:assert";
const css = readFileSync(new URL("../www/css/saad-redesign.css", import.meta.url), "utf8");
const html = readFileSync(new URL("../www/index.html", import.meta.url), "utf8");
// بطاقة الحالة داخل المعاينة تنكسر وتصغر ولا تفيض، خلاف قاعدة .stat-pill العامة
assert.match(css, /\.quick-peek-tags \.stat-pill\{white-space:normal;flex:0 1 auto;max-width:100%/);
assert.match(css, /\.quick-peek-actions>\.stat-pill\{white-space:normal;[^}]*width:100%;max-width:100%/);
// لا تمرير أفقي في المعاينة كلها
assert.match(css, /\.sheet-body:has\(\.quick-peek-head\)\{overflow-x:hidden;max-width:100%\}/);
assert.match(css, /\.quick-peek-desc\{overflow-x:hidden/);
assert.match(html, /saad-redesign\.css\?v=20261221peek1/);
console.log("quick-peek-overflow: ok");
