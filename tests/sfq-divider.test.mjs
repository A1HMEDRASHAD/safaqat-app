import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('../www/css/sfq-divider.css', import.meta.url), 'utf8');
const tokens = JSON.parse(readFileSync(new URL('../design/tokens.json', import.meta.url), 'utf8'));
assert.equal(tokens.version, '1.0.0');
assert.equal(tokens.color.garnet500, '#C4324B');
for (const cls of ['.sfq-divider','--muted','--strong','--accent','--spacing-sm','--spacing-lg','--vertical','--labeled'])
  assert.ok(css.includes(cls), `missing ${cls}`);
// no physical direction properties (RTL-safe logical only)
assert.ok(!/(margin|padding|border)-(left|right)\s*:/.test(css), 'physical property found');
assert.ok(!/\b(left|right)\s*:/.test(css), 'physical offset found');
// hard colors only inside :root token definitions, never in component rules
const componentPart = css.slice(css.indexOf('.sfq-divider {'));
assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(componentPart), 'hard color in component rule');
assert.ok(css.includes('prefers-color-scheme: dark'), 'dark vars missing');
assert.ok(css.includes('prefers-reduced-motion'), 'reduced motion missing');
console.log('sfq-divider guard: ok');

// --- Stage3 Task2: one controlled slot + color-mix fallback + token drift ---
import { readdirSync } from 'node:fs';
const index = readFileSync(new URL('../www/index.html', import.meta.url), 'utf8');
assert.equal((index.match(/data-sfq-pilot="divider-task2"/g) || []).length, 1, 'exactly one pilot slot');
assert.equal((index.match(/sfq-divider--pilot-slot/g) || []).length, 1, 'exactly one pilot-slot class');
// no other sfq-divider usage in app markup/scripts (css link excluded)
for (const f of readdirSync(new URL('../www/js', import.meta.url)))
  if (f.endsWith('.js')) assert.ok(!readFileSync(new URL(`../www/js/${f}`, import.meta.url), 'utf8').includes('sfq-divider'), `sfq-divider leaked into ${f}`);
// legacy hooks preserved on the slot
assert.ok(index.includes('class="footer-dot sfq-divider sfq-divider--pilot-slot"'), 'legacy footer-dot hook kept');
// color-mix only inside @supports, rgba fallback defined before it
assert.ok(css.includes('@supports (color: color-mix('), '@supports color-mix missing');
assert.ok(css.indexOf('rgba(33, 20, 23, .14)') < css.indexOf('@supports'), 'fallback must precede enhancement');
assert.ok(!/--sfq-divider-[a-z-]*:\s*color-mix/.test(css.slice(0, css.indexOf('@supports'))), 'unguarded color-mix');
// token drift: duplicated CSS values must equal design/tokens.json
for (const [cssVar, tokenVal] of [
  ['--sfq-color-garnet-500', tokens.color.garnet500],
  ['--sfq-color-ink', tokens.color.ink],
  ['--sfq-divider-label-color', tokens.color.textMuted],
]) assert.ok(css.includes(`${cssVar}: ${tokenVal}`), `token drift ${cssVar}`);
assert.ok(css.includes(`--sfq-color-ink: ${tokens.color.dark.text}`), 'dark ink drift');
assert.ok(css.includes(`--sfq-divider-label-color: ${tokens.color.dark.textSecondary}`), 'dark label drift');
for (const px of [8, 12, 16, 24]) assert.ok(tokens.spacePx.includes(px) && css.includes(`: ${px}px`), `space drift ${px}`);
assert.ok(css.includes(`block-size: ${tokens.divider.thicknessPx}px`), 'thickness drift');
console.log('sfq-divider task2 guard: ok');
