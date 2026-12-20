import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("2A: build-apk.yml يبني APK مباشر وAAB لمتجر Play بعلم SAAD_STORE_BUILD=true", () => {
  const yml = read(".github/workflows/build-apk.yml");
  assert.match(yml, /SAAD_STORE_BUILD:\s*"false"/);
  assert.match(yml, /SAAD_STORE_BUILD=true\s+npm run build:native-web/);
  assert.match(yml, /assembleRelease/);
  assert.match(yml, /bundleRelease/);
});

test("2A: توافق متاجر التطبيقات — لا أسعار ولا روابط شراء خارجية في الباقات ومساعد التطبيق", () => {
  const views = read("www/js/deeplink-views.js");
  assert.doesNotMatch(views, /PUBLIC_SITE_URL/);
  assert.doesNotMatch(views, /pkg\.price/);
  assert.doesNotMatch(views, /pkg\.currency/);
  assert.doesNotMatch(views, /تجديد باقتي من موقع الدار/);

  const assistant = read("www/js/assistant.js");
  assert.match(assistant, /if \(MODE === "app"\) return "";/);
  assert.match(assistant, /case "open-url":\s*\{\s*if \(MODE === "app"\)/);
  assert.match(assistant, /Authorization = "Bearer " \+ idToken/);
});

test("2A: إصلاح فحص التحديثات وسباق حد الأجهزة وتوحيد عنوان الجسر وتسمية SAAD", () => {
  const core = read("www/js/core-sync.js");
  assert.match(core, /Store\.latestRelease\.versionName \|\| Store\.latestRelease\.version \|\| Store\.latestRelease\.tag/);
  assert.match(core, /blockedByDeviceLimit = !privileged && Store\.deviceAccess\?\.allowed === false/);
  assert.match(core, /appName: "SAAD"/);

  const fb = read("www/js/firebase-config.js");
  assert.ok(fb.includes('BRIDGE_BASE_URL = "https://api.safaqatkitabiya.com"'));
  const cfg = read("landing/config.js");
  assert.ok(cfg.includes("https://api.safaqatkitabiya.com/public/apk/"));
  assert.doesNotMatch(cfg, /workers\.dev/);

  const portal = read("www/js/author-portal.js");
  assert.doesNotMatch(portal, /authorEmail:/);

  const settings = read("www/js/settings-engine.js");
  assert.doesNotMatch(settings, /id="fp-persona"/);
  assert.match(settings, /data-app-theme="dark"/);
  assert.match(settings, /data-app-theme="light"/);

  for (const rel of [
    "www/index.html", "www/js/app.js", "www/js/discovery-engine.js",
    "www/js/settings-engine.js", "www/js/author-portal.js",
    "www/js/podcast-engine.js", "www/js/podcast-player.js",
    "www/js/reader-tools.js", "www/js/native-bridge.js"
  ]) {
    assert.ok(!read(rel).includes("منصة ص"), `بقيت تسمية قديمة في ${rel}`);
  }
});

test("2B: تحصين قارئ EPUB ضد XSS وتقييد ألوان التظليل", () => {
  const reader = read("www/js/reader-engine.js");
  assert.match(reader, /svg, foreignObject, math/);
  assert.match(reader, /name\.startsWith\("on"\)/);
  assert.match(reader, /javascript\|vbscript\|file/);
  assert.match(reader, /SAFE_HIGHLIGHT_COLORS/);
  assert.match(reader, /if \(!rawSrc \|\| \/\^https\?:\|\^data:\|\^javascript:\/i\.test\(rawSrc\)\)\s*\{\s*img\.remove\(\);/);
});

test("2B: قفل البصمة الحاجب وإعادة القفل والملفات العائلية وPIN وفلترة الورقي والروابط الآمنة", () => {
  const app = read("www/js/app.js");
  assert.match(app, /BIOMETRIC_RELOCK_AFTER_MS/);
  assert.match(app, /setAttribute\("inert", ""\)/);
  assert.match(app, /appStateChange/);
  assert.match(app, /if \(isPaperOnlyBook\(ob\)\) continue;/);
  assert.match(app, /safeHttpUrl\(bar\.linkUrl\)/);
  assert.match(app, /safeHttpUrl\(dev\.url\)/);

  const guide = read("www/js/safety-guide.js");
  assert.match(guide, /z-index:350/);
  assert.doesNotMatch(guide, /2147483000/);
  assert.match(guide, /isLockScreenActive/);

  const core = read("www/js/core-sync.js");
  assert.match(core, /where\("profileId", "==", profileId\)/);
  assert.match(core, /PBKDF2/);
  assert.match(core, /export async function verifyPin/);
  assert.match(core, /async clearCloudVaultData\(\)/);

  const settings = read("www/js/settings-engine.js");
  assert.match(settings, /PIN_LOCK_STORAGE_KEY/);
  assert.match(settings, /LocalVault\.clearCloudVaultData\(\)/);

  const nb = read("www/js/native-bridge.js");
  assert.match(nb, /export function sanitizeInternalRoute/);
  assert.match(nb, /MAX_INCOMING_BASE64_CHARS/);

  const disc = read("www/js/discovery-engine.js");
  assert.match(disc, /const book = rawBook && !isPaperOnlyBook\(rawBook\) \? rawBook : null;/);
  assert.match(disc, /safeHttpUrl\(url\)/);
});

test("2C-2D: طبقة إعادة التصميم Garnet + داكن دافئ افتراضي مع فاتح + قارئ هادئ + لا زجاج على البطاقات", () => {
  const html = read("www/index.html");
  assert.match(html, /data-sfq-surface="saad"/);
  assert.match(html, /data-sfq-theme="dark"/);
  assert.match(html, /saad_theme_v1/);
  assert.match(html, /sfq-tokens\.css/);
  assert.match(html, /saad-redesign\.css/);

  const css = read("www/css/saad-redesign.css");
  assert.match(css, /#140E10/);
  assert.match(css, /#1F1619/);
  assert.match(css, /#F5ECE6/);
  assert.match(css, /#FBF7F2/);
  assert.match(css, /#211417/);
  assert.match(css, /#C4324B/);
  assert.match(css, /#EC6B7E/);
  assert.match(css, /html\[dir="ltr"\]\s*\{\s*direction:\s*ltr;/);
  assert.match(css, /max-inline-size:\s*38rem\s*!important/);
  assert.match(css, /backdrop-filter:\s*none\s*!important/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /prefers-reduced-transparency:\s*reduce/);
});

test("2E: أداء وشبكة ضعيفة — single-flight وTTL وتقليل الاستطلاع وحماية القارئ", () => {
  const core = read("www/js/core-sync.js");
  assert.match(core, /CORE_LOAD_TTL_MS/);
  assert.match(core, /coreLoadPromise/);
  assert.match(core, /skipRefreshEntitlement:\s*true/);
  assert.match(core, /limit\(200\)/);
  assert.match(core, /withRetry\(/);

  for (const rel of ["www/js/assistant.js", "landing/assistant.js"]) {
    const src = read(rel);
    assert.match(src, /FLAG_MS = 120000/);
    assert.match(src, /if \(document\.hidden\) return Promise\.resolve\(\)/);
  }
  assert.match(read("www/js/i18n.js"), /reader-root/);
  assert.match(read("www/js/assistant.js"), /reader-root/);

  const disc = read("www/js/discovery-engine.js");
  assert.match(disc, /loading="lazy" decoding="async"/);
});

test("2F: صفحة الهبوط — هوية SAAD داكنة افتراضية مع فاتح وتطابق التوكنات وإيقاف rAF خارج الشاشة", () => {
  const lHtml = read("landing/index.html");
  assert.match(lHtml, /data-sfq-surface="landing"/);
  assert.match(lHtml, /data-sfq-theme="dark"/);
  assert.match(lHtml, /btn-landing-theme/);
  assert.match(lHtml, /Amiri/);
  assert.match(lHtml, /sfq-tokens\.css/);
  assert.match(lHtml, /landing-redesign\.css/);

  assert.equal(read("landing/sfq-tokens.css"), read("www/css/sfq-tokens.css"));

  const lApp = read("landing/app.js");
  assert.match(lApp, /heroVisible/);
  assert.match(lApp, /IntersectionObserver/);
  assert.match(lApp, /saad_landing_theme_v1/);
  assert.doesNotMatch(lApp, /catalog\/books\.json", \{ cache: "no-store" \}/);
  assert.doesNotMatch(lApp, /\/features", \{ cache: "no-store" \}/);

  const lCss = read("landing/landing-redesign.css");
  assert.match(lCss, /#140E10/);
  assert.match(lCss, /#FBF7F2/);
  assert.match(lCss, /#C4324B/);
  assert.match(lCss, /border-radius:\s*9999px\s*!important/);
  assert.match(lCss, /backdrop-filter:\s*none\s*!important/);
});
