import { readFileSync } from "node:fs";
import assert from "node:assert";
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const portal = read("www/js/author-portal.js");
const app = read("www/js/app.js");
const settings = read("www/js/settings-engine.js");
const css = read("www/css/saad-redesign.css");
// 1) حفظ المقتطف ينشئ المستند إن غاب + لا خطأ خام
assert.match(portal, /setDoc\(doc\(db, "author_snippets", existingSnippet\.id\)/);
assert.match(portal, /\{ merge: true \}/);
assert.match(app, /تعذر إتمام العملية حالياً/);
// 2) بطاقة الكتاب: كبسولة وسط الغلاف سطر واحد، قلب وعين تحت الغلاف
assert.match(css, /\.book-cover-stage \.book-badge-top\{[^}]*right:50%/);
assert.match(css, /\.book-cover-stage \.book-fav-floating\{top:auto!important;bottom:8px/);
assert.match(css, /\.book-cover-stage \.book-peek-floating\{bottom:8px;right:8px/);
// تنبيه مرتب لا أسود على أحمر
assert.match(css, /\.toast-item\.toast-danger\{[^}]*color:#FFF8F4/);
// 3) كبسولتا الحساب بعرض واحد + اشتراك قابل للضغط + نافذة توثيق
assert.match(settings, /id="btn-acct-subscription"/);
assert.match(settings, /data-verified-info/);
assert.match(settings, /verifiedBadgeHtml\(\)/);
assert.match(css, /\.acct-pills \.stat-pill\{width:100%/);
assert.match(app, /openVerifiedInfoSheet/);
assert.match(app, /closest\("\.verified-crimson, \[data-verified-info\]"\)/);
// 4) التحية أكبر قليلاً
assert.match(css, /\.greeting-title\{font-size:clamp\(\.86rem,3\.3vw,1\.06rem\)!important\}/);
console.log("ahmed-round2 ok");
