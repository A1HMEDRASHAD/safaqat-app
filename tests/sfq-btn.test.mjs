import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const css = readFileSync(new URL('../www/css/sfq-btn.css', import.meta.url), 'utf8');
const discovery = readFileSync(new URL('../www/js/discovery-engine.js', import.meta.url), 'utf8');
const index = readFileSync(new URL('../www/index.html', import.meta.url), 'utf8');

// Effective legacy geometry / glass / states preserved exactly.
for (const value of [
  'display: inline-flex',
  'align-items: center',
  'justify-content: center',
  'gap: 8px',
  'min-height: 44px',
  'padding-inline: 20px',
  'border-radius: var(--r-control, 8px)',
  'font-weight: 600',
  'font-size: 0.94rem',
  'line-height: 1',
  'white-space: nowrap',
  'transition: transform 0.24s var(--ease-spring), box-shadow 0.24s var(--ease-spring), background-color 0.2s ease, opacity 0.2s ease',
  'transform: scale(0.95)',
  'opacity: 0.52',
  'pointer-events: none',
  'background: rgba(255, 255, 255, 0.58)',
  'backdrop-filter: blur(14px)',
  '-webkit-backdrop-filter: blur(14px)',
  'color: var(--text-primary)',
  'border: 1px solid rgba(255, 255, 255, 0.8)',
  'box-shadow: var(--glass-inner-highlight), var(--shadow-xs)'
]) {
  assert.ok(css.includes(value), `missing preserved value: ${value}`);
}
assert.ok(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.sfq-btn\s*\{\s*transition:\s*none;/.test(css), 'reduced motion disables transition');
assert.ok(!/(margin|padding|border)-(left|right)\s*:/.test(css), 'physical property');

// Exactly one pilot slot: qp-full-page, legacy classes/text/icon/flex preserved.
assert.ok(
  discovery.includes('<button type="button" class="btn btn-ghost sfq-btn sfq-btn--ghost" data-sfq-pilot="btn-ghost-qp-full-page" style="flex:1;" id="qp-full-page">'),
  'qp-full-page pilot button preserved'
);
assert.ok(discovery.includes('<i data-lucide="maximize-2"></i>'), 'icon preserved');
assert.ok(discovery.includes('<span>صفحة الكتاب</span>'), 'text preserved');

// Click handler untouched.
assert.ok(discovery.includes('slot.querySelector("#qp-full-page")?.addEventListener("click", () => {'), 'click hook preserved');
assert.ok(discovery.includes('ctx.navigate(`book/${encodeURIComponent(book.id)}`);'), 'navigation preserved');

// No leak beyond discovery-engine.js; one CSS link; no markup in index.
let total = 0;
for (const file of readdirSync(new URL('../www/js', import.meta.url))) {
  if (!file.endsWith('.js')) continue;
  const source = readFileSync(new URL(`../www/js/${file}`, import.meta.url), 'utf8');
  const count = (source.match(/data-sfq-pilot="btn-ghost-qp-full-page"/g) || []).length;
  total += count;
  if (file !== 'discovery-engine.js') {
    assert.equal(count, 0, `pilot leak in ${file}`);
    assert.ok(!source.includes('sfq-btn'), `component leak in ${file}`);
  }
}
assert.equal(total, 1, 'exactly one qp-full-page pilot button');
assert.ok(!index.includes('sfq-btn"'), 'no button component in index markup');
assert.equal((index.match(/sfq-btn\.css/g) || []).length, 1, 'one css link');

console.log('sfq-btn guard: ok (ghost qp-full-page)');
