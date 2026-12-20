import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const css = readFileSync(new URL('../www/css/sfq-chip.css', import.meta.url), 'utf8');
const discovery = readFileSync(new URL('../www/js/discovery-engine.js', import.meta.url), 'utf8');
const index = readFileSync(new URL('../www/index.html', import.meta.url), 'utf8');

// Effective legacy geometry / glass / active red / press preserved exactly.
for (const value of [
  'display: inline-flex',
  'align-items: center',
  'gap: 6px',
  'min-height: 40px',
  'padding-inline: 15px',
  'border-radius: var(--r-chip, 999px)',
  'background: rgba(255, 255, 255, 0.62)',
  'backdrop-filter: blur(14px) saturate(var(--glass-saturate))',
  'border: 1px solid rgba(255, 255, 255, 0.82)',
  'color: var(--text-secondary)',
  'font-size: 0.86rem',
  'font-weight: 600',
  'white-space: nowrap',
  'box-shadow: var(--glass-inner-highlight), var(--shadow-xs)',
  'transition: transform 0.22s var(--ease-spring), background-color 0.2s ease, color 0.2s ease',
  'transform: scale(0.94)',
  'background: linear-gradient(135deg, var(--crimson-primary), var(--crimson-deep))',
  'border-color: transparent',
  'box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.4), var(--shadow-crimson)'
]) {
  assert.ok(css.includes(value), `missing preserved value: ${value}`);
}
assert.ok(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.sfq-chip\s*\{\s*transition:\s*none;/.test(css), 'reduced motion disables transition');
assert.ok(!/(margin|padding|border)-(left|right)\s*:/.test(css), 'physical property');

// Exactly the four pick-len chips, in order, first active, texts/data preserved.
const chips = [...discovery.matchAll(/<button type="button" class="filter-chip( active)? sfq-chip" data-sfq-pilot="chip-pick-len" data-pick-len="([^"]+)">([^<]+)<\/button>/g)]
  .map((m) => [Boolean(m[1]), m[2], m[3]]);
assert.deepEqual(chips, [
  [true, 'any', 'أي طول'],
  [false, 'short', 'جلسة سريعة'],
  [false, 'medium', 'قراءة مسائية'],
  [false, 'long', 'رحلة مطوّلة']
], 'four pick-len chips preserved in order');

// Click handler / active toggling untouched.
assert.ok(discovery.includes('slot.querySelectorAll("[data-pick-len]")'), 'pick-len selector preserved');
assert.ok(discovery.includes('chosenLen = btn.getAttribute("data-pick-len")'), 'data read preserved');
assert.ok(discovery.includes('b.classList.toggle("active", b === btn)'), 'active toggle preserved');

// No leak beyond discovery-engine.js; one CSS link; no markup in index.
let total = 0;
for (const file of readdirSync(new URL('../www/js', import.meta.url))) {
  if (!file.endsWith('.js')) continue;
  const source = readFileSync(new URL(`../www/js/${file}`, import.meta.url), 'utf8');
  const count = (source.match(/data-sfq-pilot="chip-pick-len"/g) || []).length;
  total += count;
  if (file !== 'discovery-engine.js') {
    assert.equal(count, 0, `pilot leak in ${file}`);
    assert.ok(!source.includes('sfq-chip'), `component leak in ${file}`);
  }
}
assert.equal(total, 4, 'exactly four pick-len pilot chips');
assert.ok(!index.includes('sfq-chip"'), 'no chip component in index markup');
assert.equal((index.match(/sfq-chip\.css/g) || []).length, 1, 'one css link');

console.log('sfq-chip guard: ok (4 pick-len chips)');
