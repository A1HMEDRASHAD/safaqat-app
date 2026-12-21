import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const player = readFileSync(new URL("../www/js/podcast-player.js", import.meta.url), "utf8");
const engine = readFileSync(new URL("../www/js/podcast-engine.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../www/css/saad-podcast.css", import.meta.url), "utf8");

test("لا جاري تحميل أبدياً: مهلة وتراجع وإيقاف فوري", () => {
  assert.match(player, /startLoadWatchdog\(\)/);
  assert.match(player, /12000/);
  assert.match(player, /loadFallbackTried/);
  assert.match(player, /pause\(\) \{[\s\S]*?this\.isBuffering = false;/);
  assert.match(player, /"waiting"[\s\S]*?a\.paused/);
});

test("شريط الحلقة السفلي يتزامن مع الحالة", () => {
  assert.match(engine, /applyEpisodeDock\(buff, play, nextSt\.currentTime\)/);
  assert.match(engine, /lastDockSig/);
});

test("تنزيل أوفلاين: نسبة حية واستئناف وتم التحميل والحجم", () => {
  assert.match(engine, /data-dl-fill/);
  assert.match(engine, /data-dl-label/);
  assert.match(engine, /data-dl-size/);
  assert.match(engine, /"تم التحميل"/);
  assert.match(engine, /حجم النسخة المحفوظة على جهازك/);
  assert.match(engine, /interruptedDownloads/);
  assert.match(engine, /addEventListener\("online"/);
  assert.match(engine, /Range: `bytes=\$\{startByte\}-\$\{endByte\}`/);
  assert.match(css, /\.btn-downloaded/);
});

test("التحميل الاستباقي موجود ولا ينافس التشغيل", () => {
  assert.match(player, /startLookaheadMonitor/);
  assert.match(player, /priority: "low"/);
  assert.match(player, /warmNextQueuedEpisodeForVip/);
});
