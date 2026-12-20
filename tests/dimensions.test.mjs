import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('../www/css/editorial-sanctuary.css', import.meta.url), 'utf8');
assert.ok(!css.includes('[class*='), 'no substring card selectors');
assert.match(css, /--r-card:22px/);
assert.match(css, /--r-prominent:26px/);
assert.match(css, /height:auto/);
assert.match(css, /min-width:0/);
assert.match(css, /overflow-wrap:break-word/);
assert.match(css, /@media \(max-width:430px\)/);
assert.match(css, /@media \(max-width:320px\)/);
assert.ok(!/\.book-card-title\{[^}]*(?<!line-)height:\d/.test(css), 'no fixed title height');
for (const w of [320,360,390,412,430]) {
  const gap = w<=360?8:10, pad = w<=360?7:8;
  const text = (w-24-gap)/2 - 2*pad - 2;
  assert.ok(text>100, `${w}px text column ${text}`);
}
console.log('dimensions ok');
