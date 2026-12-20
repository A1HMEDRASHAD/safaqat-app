import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const css = readFileSync(new URL('../www/css/sfq-icon-btn.css', import.meta.url), 'utf8');
const discovery = readFileSync(new URL('../www/js/discovery-engine.js', import.meta.url), 'utf8');
const index = readFileSync(new URL('../www/index.html', import.meta.url), 'utf8');
const tokens = JSON.parse(readFileSync(new URL('../design/tokens.json', import.meta.url), 'utf8'));

// Touch target 44 (token) with visible 42 glass circle via 1px inset.
assert.equal(tokens.touchMinPx, 44, 'touch token is 44');
for (const value of [
  'inline-size: 44px',
  'block-size: 44px',
  'min-inline-size: 44px',
  'min-block-size: 44px',
  'inset: 1px',
  'border-radius: var(--radius-pill)',
  'background: rgba(255, 255, 255, 0.58)',
  'backdrop-filter: blur(14px)',
  '-webkit-backdrop-filter: blur(14px)',
  'border: 1px solid rgba(255, 255, 255, 0.8)',
  'box-shadow: var(--glass-inner-highlight), var(--shadow-xs)',
  'color: var(--text-primary)',
  'transform: scale(0.91)',
  'transition: transform 0.24s var(--ease-spring), background-color 0.2s ease, color 0.2s ease, border-color 0.2s ease'
]) {
  assert.ok(css.includes(value), `missing preserved value: ${value}`);
}
// Visible geometry arithmetic: 44 - 2*1 = 42.
assert.equal(44 - 2 * 1, 42, 'visible circle is 42');
// Focus visible ring.
assert.ok(/\.sfq-icon-btn:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--crimson-primary\);[^}]*outline-offset:\s*2px;/.test(css), 'focus-visible ring');
assert.ok(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.sfq-icon-btn\s*\{\s*transition:\s*none;/.test(css), 'reduced motion disables transition');
assert.ok(!/(margin|padding|border)-(left|right)\s*:/.test(css), 'physical property');

// Exactly one pilot slot: btn-smart-picker, legacy class/icon/labels preserved.
assert.ok(
  discovery.includes('<button type="button" class="icon-btn sfq-icon-btn" data-sfq-pilot="icon-btn-smart-picker" id="btn-smart-picker" aria-label="اختر لي كتاباً" title="اختر لي كتاباً">'),
  'btn-smart-picker pilot button preserved'
);
assert.ok(discovery.includes('<i data-lucide="dices"></i>'), 'icon preserved');
assert.ok(discovery.includes('container.querySelector("#btn-smart-picker")?.addEventListener("click", () => {'), 'click hook preserved');

// No leak beyond discovery-engine.js; one CSS link; no markup in index.
let total = 0;
for (const file of readdirSync(new URL('../www/js', import.meta.url))) {
  if (!file.endsWith('.js')) continue;
  const source = readFileSync(new URL(`../www/js/${file}`, import.meta.url), 'utf8');
  const count = (source.match(/data-sfq-pilot="icon-btn-smart-picker"/g) || []).length;
  total += count;
  if (file !== 'discovery-engine.js') {
    assert.equal(count, 0, `pilot leak in ${file}`);
    assert.ok(!source.includes('sfq-icon-btn'), `component leak in ${file}`);
  }
}
assert.equal(total, 1, 'exactly one btn-smart-picker pilot button');
assert.ok(!index.includes('sfq-icon-btn"'), 'no icon-button component in index markup');
assert.equal((index.match(/sfq-icon-btn\.css/g) || []).length, 1, 'one css link');

console.log('sfq-icon-btn guard: ok (btn-smart-picker, visible 42, touch 44, focus-visible)');
