import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
const s=fs.readFileSync(new URL("../www/js/assistant.js",import.meta.url),"utf8");
test("natural chat, books only when relevant",()=>{
 assert.ok(s.includes("wantsBooks")); assert.ok(s.includes("فهمتك. حدّد لي أكثر"));
 assert.ok(!s.includes("'<div class=\"sa-quick-chips\">' + QUICK.map")); });
