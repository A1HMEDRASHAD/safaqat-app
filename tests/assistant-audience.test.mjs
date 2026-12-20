import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
for(const f of ["../www/js/assistant.js","../landing/assistant.js"]){
 const s=fs.readFileSync(new URL(f,import.meta.url),"utf8");
 test("assistant audience gate "+f,()=>{ assert.ok(s.includes("/assistant/access")); assert.ok(s.includes("assistant.surface.")); assert.ok(s.includes("accessDenied")); });
}
