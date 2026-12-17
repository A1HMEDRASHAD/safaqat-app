import { readFileSync } from "node:fs";
import assert from "node:assert";
const a = readFileSync(new URL("../www/js/assistant.js", import.meta.url), "utf8");
const app = readFileSync(new URL("../www/js/app.js", import.meta.url), "utf8");
// صفحة خاصة لا نافذة منبثقة داخل التطبيق
assert(a.includes('window.location.hash = "#assistant"'));
assert(a.includes('if (MODE === "app") { if (host) host.style.display = "none"; renderAssistantPage(); return; }'));
assert(app.includes('page === "assistant"') && app.includes("sa-assistant-page"));
// صورة دائرية صغيرة بإطار زجاجي ضبابي متوهج والاسم تحتها
assert(a.includes(".sa-page-avatar{width:76px;height:76px;border-radius:50%"));
assert(a.includes("backdrop-filter:blur(14px)") && a.includes("0 0 22px rgba(198,40,40,.28)"));
assert(a.includes('class="sa-page-name"'));
// هيكل ثابت بلا اهتزاز: ارتفاع ثابت، تمرير داخلي، لا حركة في الصفحة
assert(a.includes("height:calc(100dvh - 196px)") && a.includes("scrollbar-gutter:stable"));
assert(a.includes(".sa-page-chat *{animation:none!important}"));
// الشريط السفلي يتكيف بأدوات صفحة المساعد
assert(app.includes("assistant-new") && app.includes("assistant-settings"));
// ملم بالتطبيق: بحث شامل ونقل مباشر
assert(app.includes("window.SaadAppSearch") && a.includes("window.SaadAppSearch(query, 4)"));
assert(a.includes('route: "podcast"') && a.includes('route: "settings"') && a.includes("library?tab=offline"));
console.log("assistant-page: all checks passed");
