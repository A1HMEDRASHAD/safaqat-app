// اختبارات أساس نظام التصميم — المرحلة 1 (tokens.json v1.1.0 + sfq-tokens.css)
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const tokens = JSON.parse(readFileSync(new URL("../design/tokens.json", import.meta.url), "utf8"));
const appTokensCss = readFileSync(new URL("../www/css/sfq-tokens.css", import.meta.url), "utf8");

test("tokens.json يحفظ توافق المرحلة 2 (v1.0.0) ويضيف قرارات المرحلة 1 (1.1.0)", () => {
  assert.equal(tokens.version, "1.0.0");
  assert.equal(tokens.phase1Version, "1.2.0");
  assert.equal(tokens.color.garnet500, "#C4324B");
  assert.equal(tokens.color.garnet600, "#A3243A");
  assert.equal(tokens.color.garnet400, "#D94F67");
  assert.equal(tokens.color.paper, "#FBF7F2");
  assert.equal(tokens.color.ink, "#211417");
  assert.equal(tokens.font.ui, "IBM Plex Sans Arabic");
  assert.equal(tokens.font.heading, "Tajawal");
  assert.equal(tokens.font.literary, "Amiri");
  assert.equal(tokens.touchMinPx, 44);
  assert.equal(tokens.defaultTheme.saad, "dark");
  assert.equal(tokens.defaultTheme.allowUserToggle, true);
  assert.equal(tokens.currencyFallback.symbol, "ج.م");
  assert.equal(tokens.currencyFallback.code, "EGP");
  assert.equal(tokens.redesign.icons.library, "lucide");
  assert.equal(tokens.redesign.icons.allowEmojiInUi, false);
  assert.equal(tokens.redesign.rules.glassFloatingOnly, true);
  assert.equal(tokens.redesign.rules.logicalRtlOnly, true);
  assert.equal(tokens.redesign.rules.noArabicLetterSpacing, true);
  assert.equal(tokens.redesign.rules.preserveLegacyDeadClasses, true);
  assert.equal(tokens.redesign.componentStates.length, 9);
  assert.deepEqual(tokens.redesign.reader.themes, ["paper", "white", "dark", "sepia"]);
  assert.equal(tokens.redesign.reader.maxWidthRem, 38);
  assert.deepEqual(tokens.redesign.radiusScalePx, {
    media: 12, control: 16, card: 22, sheet: 28, floating: 26, pill: 9999
  });
});

test("sfq-tokens.css يعلن طبقات @layer وGarnet الأخف والداكن الدافئ بلا أحمر قديم أو خصائص فيزيائية", () => {
  assert.match(appTokensCss, /@layer sfq\.reset, sfq\.tokens, sfq\.base, sfq\.components, sfq\.surfaces, sfq\.utilities;/);
  assert.match(appTokensCss, /--sfq-garnet-500:\s*#C4324B;/);
  assert.match(appTokensCss, /--sfq-garnet-600:\s*#A3243A;/);
  assert.match(appTokensCss, /--sfq-garnet-400:\s*#D94F67;/);
  assert.match(appTokensCss, /--sfq-bg:\s*#FBF7F2;/);
  assert.match(appTokensCss, /--sfq-ink:\s*#211417;/);
  assert.match(appTokensCss, /data-sfq-surface="saad"\]:not\(\[data-sfq-theme="light"\]\)/);
  assert.match(appTokensCss, /--sfq-bg:\s*#140E10;/);
  assert.match(appTokensCss, /--sfq-surface:\s*#1F1619;/);
  assert.match(appTokensCss, /--sfq-ink:\s*#F5ECE6;/);
  assert.doesNotMatch(appTokensCss, /#C62828|#9B1C1C/i);
  assert.doesNotMatch(appTokensCss, /backdrop-filter\s*:/i);
  assert.doesNotMatch(appTokensCss, /(margin|padding)-(left|right)\s*:/i);
  assert.doesNotMatch(appTokensCss, /letter-spacing\s*:/i);
  assert.match(appTokensCss, /font-variant-numeric:\s*tabular-nums;/);
  assert.match(appTokensCss, /prefers-reduced-motion:\s*reduce/);
});

test("تطابق نسخة sfq-tokens.css عبر الأسطح المتاحة محلياً دون انجراف", () => {
  for (const sibling of [
    "../../safaqat-store-wep/css/sfq-tokens.css",
    "../../sfaqaat-kontrol/css/sfq-tokens.css"
  ]) {
    const u = new URL(sibling, import.meta.url);
    if (existsSync(u)) {
      assert.equal(readFileSync(u, "utf8"), appTokensCss, sibling);
    }
  }
});
