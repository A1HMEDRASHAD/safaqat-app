import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read=(p)=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("buttons reflect action, download percent+bar, partial resume persistent",()=>{
 const css=read("www/css/saad-app.css"),app=read("www/js/app.js"),core=read("www/js/core-sync.js"),disc=read("www/js/discovery-engine.js"),fb=read("www/js/firebase-config.js");
 assert.ok(css.includes("button:active")&&css.includes('button[aria-busy="true"]::after')&&css.includes(".dl-progress-fill"));
 assert.ok(app.includes("is-pressed"));
 assert.ok(!core.includes("await persistActiveProfileMeta({ favorites"));
 assert.ok(disc.includes('aria-pressed')&&disc.includes("btn.classList.toggle(\"btn-soft\", !already)"));
 assert.ok(disc.includes("dl-progress")&&disc.includes("جاري التحميل ${pct}%")&&disc.includes("استكمال التحميل"));
 assert.ok(core.includes('"book_chunks"')&&core.includes("saveBookChunk")&&core.includes("VAULT_DB_VERSION = 4"));
 assert.ok(fb.includes("partialStore.saveChunk")&&fb.includes("partialStore.load"));
});
