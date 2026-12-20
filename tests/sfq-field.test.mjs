import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const css = readFileSync(new URL('../www/css/sfq-field.css', import.meta.url), 'utf8');
const library = readFileSync(new URL('../www/js/library-engine.js', import.meta.url), 'utf8');
const index = readFileSync(new URL('../www/index.html', import.meta.url), 'utf8');
const tokens = JSON.parse(readFileSync(new URL('../design/tokens.json', import.meta.url), 'utf8'));

// Effective legacy geometry/surface preserved exactly (app + glass cascade).
for (const value of [
  'display: flex',
  'flex-direction: column',
  'gap: 6px',
  'font-size: 0.84rem',
  'font-weight: 700',
  'color: var(--text-secondary)',
  'inline-size: 100%',
  'min-block-size: 46px',
  'padding-block: 10px',
  'padding-inline: 14px',
  'border-radius: var(--radius-sm)',
  'border: 1px solid rgba(255, 255, 255, 0.85)',
  'background: rgba(255, 255, 255, 0.66)',
  'backdrop-filter: blur(14px)',
  '-webkit-backdrop-filter: blur(14px)',
  'box-shadow: var(--glass-inner-highlight), var(--shadow-xs)',
  'color: var(--text-primary)',
  'transition: border-color 0.2s ease, background-color 0.2s ease, box-shadow 0.2s ease'
]) {
  assert.ok(css.includes(value), `missing preserved value: ${value}`);
}
// Touch target: 46px block size clears the 44px token minimum.
assert.ok(46 >= tokens.touchMinPx, 'field height clears touch minimum');
// Focus state: glass border/shadow over the legacy white focus background.
assert.ok(
  /\.sfq-field__input:focus\s*\{[^}]*border-color:\s*var\(--crimson-border\);[^}]*background:\s*#FFFFFF;[^}]*box-shadow:\s*0 0 0 3px rgba\(198, 40, 40, 0\.16\), var\(--glass-inner-highlight\);[^}]*outline:\s*none;/.test(css),
  'focus state preserved'
);
assert.ok(/@media \(prefers-reduced-transparency: reduce\)[\s\S]*\.sfq-field__input\s*\{[^}]*background:\s*rgba\(255, 255, 255, 0\.97\);[^}]*backdrop-filter:\s*none;/.test(css), 'reduced transparency preserved');
assert.ok(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.sfq-field__input\s*\{[^}]*transition:\s*none;/.test(css), 'reduced motion disables transition');
assert.ok(!/(margin|padding|border)-(left|right)\s*:/.test(css), 'physical property');

// Exactly one pilot slot: shelf-name field, legacy classes/label/hooks kept.
assert.ok(
  library.includes('<div class="field-group sfq-field" data-sfq-pilot="field-shelf-name">'),
  'shelf-name pilot group preserved'
);
assert.ok(
  library.includes('<label class="field-label sfq-field__label" for="input-shelf-name">اسم الرف</label>'),
  'shelf-name label preserved'
);
assert.ok(library.includes('id="input-shelf-name"'), 'input id preserved');
assert.ok(library.includes('class="field-input sfq-field__input"'), 'input classes preserved');
assert.ok(
  library.includes('placeholder="مثلاً: روايات الفانتازيا، قراءات السفر، مراجع..."'),
  'placeholder preserved'
);
assert.ok(library.includes('value="${ctx.escapeHtml(existingShelf?.name || "")}"'), 'value binding preserved');
assert.ok(library.includes('slot?.querySelector("#input-shelf-name")?.focus();'), 'focus hook preserved');
assert.ok(
  library.includes('const name = slot.querySelector("#input-shelf-name").value.trim();'),
  'submit read hook preserved'
);
assert.ok(library.includes('<form id="form-shelf-manage"'), 'form preserved');

// No leak beyond library-engine.js; one CSS link; no markup in index.
let total = 0;
for (const file of readdirSync(new URL('../www/js', import.meta.url))) {
  if (!file.endsWith('.js')) continue;
  const source = readFileSync(new URL(`../www/js/${file}`, import.meta.url), 'utf8');
  const count = (source.match(/data-sfq-pilot="field-shelf-name"/g) || []).length;
  total += count;
  if (file !== 'library-engine.js') {
    assert.equal(count, 0, `pilot leak in ${file}`);
    assert.ok(!source.includes('sfq-field'), `component leak in ${file}`);
  }
}
assert.equal(total, 1, 'exactly one shelf-name pilot field');
assert.ok(!index.includes('sfq-field"'), 'no field component in index markup');
assert.equal((index.match(/sfq-field\.css/g) || []).length, 1, 'one css link');

console.log('sfq-field guard: ok (shelf-name only, legacy geometry/focus/hooks preserved)');
