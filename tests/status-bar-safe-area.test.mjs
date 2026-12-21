import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");

// البانر لا يصعد تحت شريط حالة الهاتف (بطارية/إشعارات/ساعة) في APK:
// أندرويد 15+ يفرض edge-to-edge وenv(safe-area-inset-top) صفر في WebView،
// فالحل Capacitor 8 SystemBars insetsHandling css + قراءة المتغير المحقون.
test("banner stays below the phone status bar in the native app", () => {
  const cfg = JSON.parse(read("capacitor.config.json"));
  assert.equal(cfg.plugins.SystemBars.insetsHandling, "css");

  const app = read("www/css/saad-app.css");
  assert.match(app, /--safe-top:\s*var\(--safe-area-inset-top, env\(safe-area-inset-top, 0px\)\)/);
  assert.match(app, /--safe-bottom:\s*var\(--safe-area-inset-bottom, env\(safe-area-inset-bottom, 0px\)\)/);

  const redesign = read("www/css/saad-redesign.css");
  // قاعدة البانر الزجاجي تضيف مسافة الأمان العلوية ولا تلغيها بحشوة ثابتة
  assert.match(redesign, /\.saad-header\{[^}]*padding-block:calc\(8px \+ var\(--safe-top,0px\)\) 4px/);
  assert.doesNotMatch(redesign, /\.saad-header\{[^}]*padding-block:8px 4px/);

  // لا استخدام مباشر لـ env() وحده في الأعلى/الأسفل (صفر في WebView أندرويد)
  for (const f of ["www/css/saad-redesign.css", "www/js/assistant.js", "www/js/launch-gates.js", "www/js/safety-guide.js"]) {
    const src = read(f);
    assert.doesNotMatch(src, /(?<!var\(--safe-area-inset-(?:top|bottom|left|right), )env\(safe-area-inset-(?:top|bottom|left|right),0px\)/, f);
  }

  const html = read("www/index.html");
  assert.ok(html.includes("viewport-fit=cover"));
  assert.ok(html.includes("20261221safearea1"));
});
