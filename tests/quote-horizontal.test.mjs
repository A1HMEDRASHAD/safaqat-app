import test from "node:test";import assert from "node:assert/strict";import {readFileSync} from "node:fs";
const app=readFileSync(new URL("../www/js/assistant.js",import.meta.url),"utf8");
const landing=readFileSync(new URL("../landing/assistant.js",import.meta.url),"utf8");
test("SAAD+landing quotes horizontal full-width adaptive, author inline",()=>{
 for(const src of [app,landing]){
  assert.match(src,/\.sa-quote-line\{display:contents\}/);
  assert.match(src,/\.sa-quote-text\{flex:1 1 240px;min-width:0;width:auto/);
  assert.match(src,/font-size:clamp\(\.92rem,4vw,1\.05rem\);line-height:1\.55/);
  assert.match(src,/\.sa-quote-author\{display:inline-block;width:auto/);
  assert.doesNotMatch(src,/sa-quote-rows|balanceQuoteLines/);
 }
});
