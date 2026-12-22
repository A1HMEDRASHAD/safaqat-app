import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
const cfg=fs.readFileSync(new URL("../scripts/configure-android.mjs",import.meta.url),"utf8");
const disc=fs.readFileSync(new URL("../www/js/discovery-engine.js",import.meta.url),"utf8");
const css=fs.readFileSync(new URL("../www/css/saad-redesign.css",import.meta.url),"utf8");
test("podcast widget loads app-closed",()=>{assert.match(cfg,/setMediaItem\(item/);assert.match(cfg,/audioUrl\.startsWith\("https:\/\/"\)/);});
test("transparent widget, normal corners, glass frame + system configure",()=>{assert.match(cfg,/radius = "24dp"/);assert.match(cfg,/#26FFFBF6/);assert.match(cfg,/reconfigurable\|configuration_optional/);});
test("continue reading carousel all unfinished",()=>{assert.match(disc,/resume-carousel/);assert.match(disc,/unfinished\.map/);assert.match(css,/scroll-snap-type:x mandatory/);});
