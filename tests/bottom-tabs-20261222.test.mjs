import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(p, "utf8");
const app = read("www/js/app.js");
const disc = read("www/js/discovery-engine.js");
const lib = read("www/js/library-engine.js");
const set = read("www/js/settings-engine.js");
const pod = read("www/js/podcast-engine.js");

// ترتيب الشريط: اكتشف، مكتبتي، بودكاست، مساحتي (خلف البودكاست يساراً)، أنا
const dock = app.slice(app.indexOf("export function restoreMainDock"), app.indexOf("export function setContextualDock"));
const order = ["discover", "library", "podcast", "my-space", "me"].map((id) => dock.indexOf(`id: "${id}"`));
assert.ok(order.every((v) => v >= 0), "كل التبويبات الخمسة موجودة");
assert.deepEqual([...order].sort((a, b) => a - b), order, "ترتيب التبويبات");
assert.ok(dock.includes('label: "مساحتي"') && dock.includes('label: "أنا"'));

// المسارات
assert.ok(app.includes('page === "my-space"') && app.includes("renderMySpace"));
assert.ok(app.includes('page === "me"') && app.includes("{ me: true }"));
assert.ok(app.includes("my-space?tab="), "روابط مكتبتي القديمة تنتقل لمساحتي");

// اكتشاف عام: أنواع + بودكاست + حالة قراءة + بلا شراء
for (const t of ["ebook", "audiobook", "podcast"]) assert.ok(disc.includes(`"${t}"`), t);
assert.ok(disc.includes("renderDiscoverPodcastHtml") && disc.includes("data-discover-show"));
assert.ok(disc.includes("قابل للقراءة") && disc.includes("غير قابل للقراءة"));
assert.ok(!/شراء|اشترِ الآن|btn-buy/.test(disc.slice(disc.indexOf("renderDiscoverPodcastHtml"), disc.indexOf("export async function renderBookDetail"))), "لا شراء في الاكتشاف");

// مكتبتي = اشتراك فقط؛ مساحتي = تنزيلات/محلي/اقتباسات/تقدم
assert.ok(lib.includes("canReadBookFull(b)") && lib.includes("متاح لاشتراكك"));
assert.ok(lib.includes("renderMySpace") && lib.includes('libState.mode = "space"'));
for (const tab of ["reading", "offline", "local", "marks"]) assert.ok(lib.includes(`data-lib-tab="${tab}"`), tab);
assert.ok(lib.includes("اقتباساتي وإشاراتي") && lib.includes("المنزّلة"));

// أنا: إعادة استخدام الإعدادات + إحصائيات/شعلة، بلا تكرار صفحات
assert.ok(set.includes("btn-me-stats") && set.includes('ctx.navigate("stats")'));
assert.ok(set.includes("btn-set-logout") && set.includes("btn-set-delete-account"));
assert.ok(set.includes('data-set-page="privacy"') && set.includes("btn-acct-subscription"));

// إزالة شريط بوابة البحث من البودكاست فقط، وبقاء البحث الموحد وبحث الحلقات
assert.ok(!pod.includes("btn-pod-unified-search"), "لا شريط بوابة بحث في البودكاست");
assert.ok(pod.includes("input-show-ep-search"), "بحث حلقات البرنامج باقٍ");
assert.ok(app.includes('page === "search"'), "البحث الموحد باقٍ");

// ثلاث لغات للعناوين الجديدة
for (const loc of ["ar", "en", "tr"]) {
  const d = JSON.parse(read(`www/locales/${loc}.json`));
  assert.ok(d.phrases["مساحتي"], `${loc} مساحتي`);
  assert.ok(d.phrases["إحصائياتي وشعلتي"], `${loc} stats`);
}
console.log("bottom-tabs OK");
// هيدر ذكي عالمي
const css = read("www/css/saad-redesign.css");
assert.ok(app.includes("header-hidden") && app.includes("keyboardOpen") && app.includes('addEventListener("scroll"'));
assert.ok(css.includes("body.header-hidden .saad-header") && css.includes("translateY(-110%)"));
assert.ok(css.includes("prefers-reduced-motion:reduce){.saad-header{transition:none}}"));
console.log("smart-header OK");
