import { readFileSync } from "node:fs";
import assert from "node:assert";

const player = readFileSync(new URL("../www/js/podcast-player.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../www/css/saad-podcast.css", import.meta.url), "utf8");

// لا أيقونة مربع إيقاف في الكبسولة؛ تصغير معبّر + إغلاق صغير أنيق
assert.doesNotMatch(player, /id="pod-float-stop"/);
assert.match(player, /id="pod-float-minimize"[\s\S]*?data-lucide="minimize-2"/);
assert.match(player, /id="pod-float-close"[\s\S]*?data-lucide="x"/);
assert.match(css, /\.pod-float-close-btn \{[^}]*width: 20px;/);

// تصغير إلى فقاعة CD دوّارة قابلة للسحب، وحذف بالسحب لمنطقة سفلية
assert.match(player, /setBubbleCollapsed\(true\)/);
assert.match(player, /bindBubbleDrag\(\)/);
assert.match(player, /pod-bubble-trash/);
assert.match(player, /drag\.armed = e\.clientY > window\.innerHeight - 150/);
assert.match(css, /\.pod-floating-capsule\.is-collapsed \{[^}]*border-radius: 50%;[^}]*touch-action: none;/);
assert.match(css, /\.pod-bubble-trash\.is-armed \{/);
// نقرة الفقاعة توسّعها، والسحب لا يفتح صفحة الحلقة
assert.match(player, /if \(this\.bubbleCollapsed\) \{\s*this\.setBubbleCollapsed\(false\);/);
assert.match(player, /bubbleSuppressClickUntil = Date\.now\(\) \+ 350/);

console.log("podcast-bubble: ok");
