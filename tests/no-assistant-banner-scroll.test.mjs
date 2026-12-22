import test from "node:test";import assert from "node:assert/strict";import {readFileSync,existsSync} from "node:fs";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("Mai/Rawi assistant removed as never existed, quotes preserved",()=>{
 for(const f of ["www/js/assistant.js","www/js/assistant-profile-brain.js","landing/assistant.js"])assert.ok(!existsSync(new URL("../"+f,import.meta.url)),f);
 for(const f of ["www/index.html","landing/index.html","www/js/app.js","www/js/settings-engine.js"])assert.ok(!/assistant|مي\/راوي/.test(read(f).replace(/safaqat_assistant_[a-z_0-9]*/g,"")),f);
 assert.ok(read("www/js/quotes.js").includes("rankedQuotes"));
 assert.ok(read("www/index.html").includes("quotes.js"));
});
test("smart banner hides while scrolling, shows on stop, all pages",()=>{
 const js=read("www/js/smart-banner.js");
 assert.ok(js.includes("scrollStopTimer=setTimeout(function(){tucked=false;apply();},180)"));
 assert.ok(js.includes("يختفي أثناء التمرير في كل الصفحات"));
 assert.ok(read("landing/smart-banner.js").includes("scrollStopTimer"));
});
