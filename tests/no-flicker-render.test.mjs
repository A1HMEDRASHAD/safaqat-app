import { readFileSync } from "node:fs";
import assert from "node:assert";

const app = readFileSync(new URL("../www/js/app.js", import.meta.url), "utf8");
const pod = readFileSync(new URL("../www/js/podcast-engine.js", import.meta.url), "utf8");

// مزامنة التقدم اللحظية لا تعيد رسم صفحات التفاصيل كاملة (وميض هيكل/محتوى)
assert.match(app, /detailPage && reason !== "entitlement_changed"\) return;/);
assert.match(app, /\["book", "author", "podcast", "episode", "local-book"\]/);
// رسمان متزامنان لنفس المسار يُدمجان في واحد
assert.match(app, /routeRenderInFlight\?\.full === full\) return routeRenderInFlight\.promise;/);

// تقدّم التنزيل يحدّث الحلقة/النسبة في مكانها، والرسم الكامل لانتقال الحالة فقط
assert.match(pod, /function syncDownloadUiInPlace\(container\)/);
assert.equal((pod.match(/if \(!syncDownloadUiInPlace\(container\)\)/g) || []).length, 3);
assert.doesNotMatch(pod, /activeShowDownloadUnsub = \(\) => \{[^}]*\n    paintShow\(\);/);
assert.doesNotMatch(pod, /activeEpDownloadUnsub = \(\) => \{[^}]*\n    paintEpisode\(\);/);

// هيكل صفحة البرنامج عند أول فتح فقط، لا عند إعادة رسم نفس البرنامج
assert.match(pod, /container\.dataset\.paintedShowId !== String\(podcastId\)/);
assert.match(pod, /container\.dataset\.paintedShowId = String\(show\.id\);/);

console.log("no-flicker-render: ok");
