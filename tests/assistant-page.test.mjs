import { readFileSync } from "node:fs";
import assert from "node:assert";
const a = readFileSync(new URL("../www/js/assistant.js", import.meta.url), "utf8");
const app = readFileSync(new URL("../www/js/app.js", import.meta.url), "utf8");
// صفحة خاصة لا نافذة منبثقة داخل التطبيق
assert(a.includes('window.location.hash = "#assistant"'));
assert(a.includes('if (MODE === "app") { if (host) host.style.display = "none"; renderAssistantPage(); return; }'));
assert(app.includes('page === "assistant"') && app.includes("sa-assistant-page"));
// صورة دائرية صغيرة بإطار زجاجي ضبابي متوهج والاسم تحتها
assert(a.includes(".sa-page-avatar{width:52px;height:52px;flex:0 0 auto;border-radius:50%"));
assert(a.includes("backdrop-filter:blur(14px)") && a.includes("0 0 22px rgba(158,27,50,.28)"));
assert(a.includes('class="sa-page-name"'));
// هيكل ثابت بلا اهتزاز: ارتفاع ثابت، تمرير داخلي، لا حركة في الصفحة
assert(a.includes("height:var(--sa-chat-height,100dvh)") && a.includes("scrollbar-gutter:stable"));
assert(a.includes(".sa-page-chat *{animation:none!important}"));
// الشريط السفلي يتكيف بأدوات صفحة المساعد
assert(app.includes("assistant-new") && app.includes("assistant-settings"));
// ملم بالتطبيق: بحث شامل ونقل مباشر
assert(app.includes("window.SaadAppSearch") && a.includes("window.SaadAppSearch(query, 4)"));
assert(a.includes('route: "podcast"') && a.includes('route: "settings"') && a.includes("library?tab=offline"));
console.log("assistant-page: all checks passed");

// صفحة كاملة كمحادثة واتساب لا بطاقة داخل صفحة
assert(a.includes("width:100vw") && a.includes("border-radius:0") && a.includes("box-shadow:none"));
assert(a.includes("sa-page-head-meta") && a.includes('document.getElementById("sa-assistant-page")'));
// التحية سطر أفقي صغير والأزرار أعلى والاقتباس بعرض كامل
const disc = readFileSync(new URL("../www/js/discovery-engine.js", import.meta.url), "utf8");
const glass = readFileSync(new URL("../www/css/saad-glass-v2.css", import.meta.url), "utf8");
assert(disc.includes("greeting-top") && disc.includes("greeting-actions"));
assert(glass.includes(".greeting-title{flex:1") && glass.includes("white-space:nowrap"));
assert(glass.includes(".greeting-actions{") && glass.includes("margin-top:-10px"));
assert(glass.includes(".greeting-strip>.sa-quote-inline{width:100%!important"));
// الاقتباس في الرئيسية والبودكاست فقط
const pod = readFileSync(new URL("../www/js/podcast-engine.js", import.meta.url), "utf8");
const lib = readFileSync(new URL("../www/js/library-engine.js", import.meta.url), "utf8");
assert(disc.includes("data-quote-host") && pod.includes("data-quote-host"));
assert(!lib.includes("data-quote-host"));
assert(a.includes('querySelector("[data-quote-host]")') && a.includes("لا اقتباس خارج الرئيسية والبودكاست"));

// صفحة كاملة حقيقية كمحادثة واتساب: لا ترويسة عامة، إدخال فوق الشريط، وميزات محادثة كاملة
assert(app.includes('classList.toggle("sa-assistant-route", page === "assistant")'));
assert(a.includes("body.sa-assistant-route #app-header") && a.includes("body.sa-assistant-route .saad-main"));
assert(a.includes("padding-bottom:calc(92px + env(safe-area-inset-bottom,0px))"));
assert(a.includes("<textarea") && a.includes("state.draft") && a.includes("e.shiftKey"));
assert(a.includes("sa-stop-btn") && a.includes("stopAssistant") && a.includes("requestSeq"));
assert(a.includes("data-sa-copy") && a.includes("msgTime") && a.includes("sa-date-chip"));
assert(a.includes("sa-scroll-bottom") && a.includes("preserve.nearBottom"));
assert(a.includes("visualViewport") && a.includes("--sa-chat-height"));
assert(a.includes("sa-page-empty") && a.includes("sa-head-new") && a.includes("sa-head-settings"));
