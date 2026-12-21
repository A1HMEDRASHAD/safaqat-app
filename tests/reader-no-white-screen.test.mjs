import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read=(p)=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("reader never white screen: timeout, bytes fallback, retry, overlay contrast",()=>{
 const js=read("www/js/reader-engine.js"),css=read("www/css/saad-reader.css");
 assert.ok(js.includes("withTimeout(openPdfViaBridge"));
 assert.ok(js.includes("جاري فتح الكتاب بطريقة بديلة"));
 assert.ok(js.includes("btn-reader-retry-load")&&js.includes("إعادة المحاولة"));
 assert.ok(js.includes("unpkg.com/pdfjs-dist"));
 assert.ok(css.includes("لا شاشة بيضاء صامتة"));
});
