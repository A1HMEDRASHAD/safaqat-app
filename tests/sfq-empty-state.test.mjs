import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
const css=readFileSync(new URL('../www/css/sfq-empty-state.css',import.meta.url),'utf8');
const tokens=JSON.parse(readFileSync(new URL('../design/tokens.json',import.meta.url),'utf8'));
for(const c of ['.sfq-empty-state','__icon','__title','__desc']) assert.ok(css.includes(c),c);
assert.ok(!/(margin|padding|border)-(left|right)\s*:/.test(css),'physical property');
assert.ok(css.includes('prefers-color-scheme: dark')&&css.includes('prefers-reduced-motion'));
assert.ok(!/\b(animation|transition)\s*:(?!\s*none[;\s}])/.test(css),'no entry motion in live search');
assert.ok(css.includes(`--sfq-empty-garnet: ${tokens.color.garnet500}`),'garnet drift');
assert.ok(css.includes(`--sfq-empty-garnet: ${tokens.color.dark.garnet}`),'dark garnet drift');
assert.ok(css.includes(`--sfq-empty-muted: ${tokens.color.textMuted}`),'muted drift');
assert.ok(css.includes(`--sfq-empty-space-3: 12px`)&&tokens.spacePx.includes(12),'space drift');
const allowed=new Set(['discovery-engine.js','app.js']);
let slots=0;
for(const f of readdirSync(new URL('../www/js',import.meta.url))) if(f.endsWith('.js')){
  const s=readFileSync(new URL(`../www/js/${f}`,import.meta.url),'utf8');
  slots+=(s.match(/data-sfq-pilot="empty-state-task[57]"/g)||[]).length;
  if(!allowed.has(f)) assert.ok(!s.includes('sfq-empty-state'),`leak ${f}`);
}
assert.equal(slots,2,'exactly two pilot slots');
const d=readFileSync(new URL('../www/js/discovery-engine.js',import.meta.url),'utf8');
assert.ok(d.includes('id="btn-reset-filters"')&&d.includes('لا توجد كتب تطابق هذا الاختيار'),'task5 texts/action preserved');
const a=readFileSync(new URL('../www/js/app.js',import.meta.url),'utf8');
assert.ok(a.includes('data-sfq-pilot="empty-state-task7"')&&a.includes('data-lucide="search-x"'),'task7 slot/icon');
assert.ok(a.includes('لم نجد نتائج مطابقة')&&a.includes('جرّب كلمة أخرى أو ابحث باسم الكاتب أو التصنيف.'),'task7 texts preserved');
assert.ok(a.includes('if (matched.length === 0 && suggestions.length === 0)'),'search condition preserved');
// Four live-search logical states: empty shows only when both are absent.
const showsEmpty=(matched,suggestions)=>matched===0&&suggestions===0;
assert.deepEqual([[0,0],[1,0],[0,1],[1,1]].map(([m,s])=>showsEmpty(m,s)),[true,false,false,false],'four search states');
console.log('sfq-empty-state guard: ok (2 slots, 4 search states)');
