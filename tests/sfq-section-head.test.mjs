import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
const css=readFileSync(new URL('../www/css/sfq-section-head.css',import.meta.url),'utf8');
const legacy=readFileSync(new URL('../www/css/saad-app.css',import.meta.url),'utf8');
const tokens=JSON.parse(readFileSync(new URL('../design/tokens.json',import.meta.url),'utf8'));
for(const c of ['.sfq-section-head','__group','__icon','__title','--flush']) assert.ok(css.includes(c),c);
assert.ok(!/(margin|padding|border)-(left|right)\s*:/.test(css),'physical property');
assert.ok(css.includes('prefers-reduced-motion'));
assert.ok(/\.sfq-section-head--flush\s*\{\s*margin-block-end:\s*0;/.test(css),'flush zeroes block-end margin');
// Geometry/font/red preserved from legacy .section-head rules
assert.ok(legacy.includes('--crimson-primary: #C62828'),'legacy red source');
assert.ok(css.includes('color: var(--crimson-primary, #C62828)'),'red preserved, no Garnet switch');
assert.ok(css.includes('font-family: var(--font-display)')&&css.includes('font-size: 1.15rem')&&css.includes('font-weight: 800'),'font preserved');
assert.ok(css.includes('--sfq-section-space-3: 12px')&&tokens.spacePx.includes(12),'space-3 drift');
assert.ok(css.includes('--sfq-section-space-2: 8px')&&tokens.spacePx.includes(8),'space-2 drift');
assert.ok(css.includes('--sfq-section-icon: 20px')&&tokens.iconPx.includes(20),'icon drift');
// Exactly one pilot slot, only in discovery-engine.js, text/icon/legacy classes preserved
let slots=0;
for(const f of readdirSync(new URL('../www/js',import.meta.url))) if(f.endsWith('.js')){
  const s=readFileSync(new URL(`../www/js/${f}`,import.meta.url),'utf8');
  slots+=(s.match(/data-sfq-pilot="section-head-task9"/g)||[]).length;
  if(!['discovery-engine.js','library-engine.js'].includes(f)) assert.ok(!s.includes('sfq-section-head'),`leak ${f}`);
}
assert.equal(slots,1,'exactly one pilot slot');
const d=readFileSync(new URL('../www/js/discovery-engine.js',import.meta.url),'utf8');
const slot=d.slice(d.indexOf('data-sfq-pilot="section-head-task9"')-200,d.indexOf('data-sfq-pilot="section-head-task9"')+400);
assert.ok(slot.includes('section-head sfq-section-head'),'legacy head class kept');
assert.ok(slot.includes('section-title-group sfq-section-head__group'),'legacy group kept');
assert.ok(slot.includes('data-lucide="quote"')&&slot.includes('section-title-icon sfq-section-head__icon'),'icon preserved');
assert.ok(slot.includes('section-title sfq-section-head__title')&&slot.includes('نبض الكتّاب'),'title text preserved');
const idx=readFileSync(new URL('../www/index.html',import.meta.url),'utf8');
assert.equal((idx.match(/sfq-section-head\.css/g)||[]).length,1,'one css link');
console.log('sfq-section-head guard: ok (1 slot)');

// Flush slot: exactly one, in library الرفوف والقوائم, inline margin removed, action preserved
const lib=readFileSync(new URL('../www/js/library-engine.js',import.meta.url),'utf8');
assert.equal((lib.match(/data-sfq-pilot="section-head-flush-library"/g)||[]).length,1,'exactly one flush slot');
assert.equal((lib.match(/sfq-section-head--flush/g)||[]).length,1,'flush modifier once');
const fslot=lib.slice(lib.indexOf('<div class="section-head sfq-section-head sfq-section-head--flush"'),lib.indexOf('data-sfq-pilot="section-head-flush-library"')+700);
assert.ok(fslot.includes('section-head sfq-section-head sfq-section-head--flush'),'flush classes');
assert.ok(!fslot.slice(0,fslot.indexOf('>')).includes('style='),'inline style removed from flush head');
assert.ok(fslot.includes('data-lucide="folder"')&&fslot.includes('الرفوف والقوائم'),'flush text/icon preserved');
assert.ok(fslot.includes('id="btn-studio-new-shelf"')&&fslot.includes('رف جديد'),'flush action preserved');
console.log('sfq-section-head flush guard: ok (1 flush slot)');
