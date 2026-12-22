import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
const cfg=fs.readFileSync(new URL("../scripts/configure-android.mjs",import.meta.url),"utf8");
const web=fs.readFileSync(new URL("../www/js/podcast-player.js",import.meta.url),"utf8");
test("luxury lock veil",()=>{assert.match(cfg,/ic_launcher_foreground/);assert.match(cfg,/GradientDrawable\.Orientation\.TL_BR/);assert.match(cfg,/medallion/);assert.doesNotMatch(cfg,/logo\.setText\("SAAD"\)/);});
test("4min prebuffer fast start",()=>{assert.match(cfg,/setBufferDurationsMs\(120_000, 240_000, 800, 1_500\)/);assert.match(web,/4194304/);});
