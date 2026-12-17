import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
const css=readFileSync(new URL('../www/css/sfq-empty-state.css',import.meta.url),'utf8');
const tokens=JSON.parse(readFileSync(new URL('../design/tokens.json',import.meta.url),'utf8'));
for(const c of ['.sfq-empty-state','__icon','__title','__desc']) assert.ok(css.includes(c),c);
assert.ok(!/(margin|padding|border)-(left|right)\s*:/.test(css),'physical property');
assert.ok(css.includes('prefers-color-scheme: dark')&&css.includes('prefers-reduced-motion'));
assert.ok(css.includes(`--sfq-empty-garnet: ${tokens.color.garnet500}`),'garnet drift');
assert.ok(css.includes(`--sfq-empty-garnet: ${tokens.color.dark.garnet}`),'dark garnet drift');
assert.ok(css.includes(`--sfq-empty-muted: ${tokens.color.textMuted}`),'muted drift');
assert.ok(css.includes(`--sfq-empty-space-3: 12px`)&&tokens.spacePx.includes(12),'space drift');
let slots=0;
for(const f of readdirSync(new URL('../www/js',import.meta.url))) if(f.endsWith('.js')){
  const s=readFileSync(new URL(`../www/js/${f}`,import.meta.url),'utf8');
  slots+=(s.match(/data-sfq-pilot="empty-state-task5"/g)||[]).length;
  if(f!=='discovery-engine.js') assert.ok(!s.includes('sfq-empty-state'),`leak ${f}`);
}
assert.equal(slots,1,'exactly one pilot slot');
const d=readFileSync(new URL('../www/js/discovery-engine.js',import.meta.url),'utf8');
assert.ok(d.includes('id="btn-reset-filters"')&&d.includes('لا توجد كتب تطابق هذا الاختيار'),'texts/action preserved');
console.log('sfq-empty-state guard: ok');
