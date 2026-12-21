import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read=(p)=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
const lum=(hex)=>{const c=hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2]};
const ratio=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
test("reader panels follow reader theme with human-readable contrast in every theme",()=>{
  const css=read("www/css/saad-redesign.css"),html=read("www/index.html");
  assert.match(css,/حارس تباين القارئ/);
  assert.match(css,/\.reader-root :where\(\.reader-control-row,\.sound-mixer-card/);
  assert.match(css,/background:var\(--reader-control-bg\)!important;color:var\(--reader-fg\)!important/);
  assert.match(css,/\.reader-root :where\(\.btn-primary,\.filter-chip\.active/);
  assert.match(css,/background:#8F1D31!important;color:#FFF8F4!important/);
  assert.match(css,/\.field-input:focus[^{]*\{[^}]*background:var\(--sfq-bg-alt\);color:var\(--sfq-ink\)/);
  assert.ok(html.includes("20261221readercontrast1"));
  // [control background, main text, secondary text, accent text] per reader theme
  const themes=[
    ["#F4ECE4","#211417","#5E4A4F","#8F1D31"], // warm
    ["#F1EFEA","#1C1917","#55504C","#8F1D31"], // pure
    ["#EADFC8","#3A2A1A","#63452B","#7C1D2E"], // sepia
    ["#2B1E24","#F5ECE6","#C9B3B8","#FF9AAD"], // amoled
  ];
  for(const [bg,fg,muted,accent] of themes){
    assert.ok(ratio(bg,fg)>=7,`${bg}/${fg}`);
    assert.ok(ratio(bg,muted)>=4.5,`${bg}/${muted}`);
    assert.ok(ratio(bg,accent)>=4.5,`${bg}/${accent}`);
  }
  assert.ok(ratio("#8F1D31","#FFF8F4")>=7);
  assert.ok(ratio("#211417","#FFF8F4")>=7);
  // Paper itself (reflow + scanned PDF) follows the chosen reader appearance
  assert.match(css,/html\[data-sfq-surface="saad"\]\[data-sfq-theme\] \.reader-root\.reader-root\[data-theme\],\.reader-root :where\(\.reader-stage,\.reader-viewport,\.reader-pages-host,\.reader-reflow-page\)\{[^}]*background:var\(--reader-bg\)!important/);
  assert.match(css,/data-theme="sepia"\] \.reader-pdf-canvas\{filter:sepia\(\.38\)[^}]*mix-blend-mode:multiply/);
  assert.match(css,/data-theme="warm"\] \.reader-pdf-canvas\{filter:sepia\(\.16\)[^}]*mix-blend-mode:multiply/);
  assert.match(css,/data-theme="amoled"\] \.reader-pdf-canvas\{filter:invert\(\.94\) hue-rotate\(180deg\)/);
  assert.match(css,/data-theme="pure"\] \.reader-pdf-canvas\{filter:none/);
  assert.match(css,/\.reader-root \.saad-switch\.on\{background:#8F1D31!important/);
});
