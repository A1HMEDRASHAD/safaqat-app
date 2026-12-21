import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
const read = f => readFileSync(new URL(f, import.meta.url), "utf8");

test("glass smart banner + footer home only", () => {
  const js = read("../www/js/smart-banner.js");
  const css = read("../www/css/smart-banner.css");
  const app = read("../www/js/app.js");
  const html = read("../www/index.html");
  // يختفي عند التمرير لأسفل ويعود عند الصعود
  assert(js.includes('"tucked"') && js.includes("d>8&&y>140") && js.includes("d<-8"), "tuck on scroll down, return on up");
  assert(js.includes('r.page==="search"||r.page==="assistant"'), "hidden on search/assistant");
  assert(js.includes("reader-root"), "hidden in reader");
  // البانر نفسه زجاجي ولا جدار خلفه
  assert(css.includes(".saad-header{background:transparent!important"), "no wall behind banner");
  assert(css.includes("rgba(255,252,248,.66)") && css.includes("blur(20px)"), "glass banner light");
  assert(css.includes('data-banner-mode="tucked"'), "tucked style");
  // التذييلة للرئيسية فقط ومخفية ابتداءً
  assert(app.includes('!(page === "discover" || page === "home")'), "footer home only");
  assert(html.includes('id="app-footer" class="saad-footer hidden"'), "footer hidden initially");
  assert(html.includes("20261221glass1"), "version bump");
});
