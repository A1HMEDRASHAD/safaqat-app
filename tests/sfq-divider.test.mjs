import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('../www/css/sfq-divider.css', import.meta.url), 'utf8');
const tokens = JSON.parse(readFileSync(new URL('../design/tokens.json', import.meta.url), 'utf8'));
assert.equal(tokens.version, '1.0.0');
assert.equal(tokens.color.garnet500, '#9E1B32');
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
