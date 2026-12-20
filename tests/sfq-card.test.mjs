import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const css = readFileSync(new URL('../www/css/sfq-card.css', import.meta.url), 'utf8');
const discoveryCss = readFileSync(new URL('../www/css/saad-discovery.css', import.meta.url), 'utf8');
const discovery = readFileSync(new URL('../www/js/discovery-engine.js', import.meta.url), 'utf8');
const index = readFileSync(new URL('../www/index.html', import.meta.url), 'utf8');

// Effective legacy geometry/surface preserved exactly (saad-discovery.css).
for (const value of [
  'display: flex',
  'align-items: center',
  'gap: 14px',
  'padding-block: 14px',
  'padding-inline: 14px',
  'border-radius: var(--radius-md)',
  'background: linear-gradient(135deg, #FFFFFF, #FDF2F2)',
  'border: 1px solid var(--crimson-border)',
  'box-shadow: var(--shadow-xs)'
]) {
  assert.ok(css.includes(value), `missing preserved value: ${value}`);
}
assert.ok(!/(margin|padding|border)-(left|right)\s*:/.test(css), 'physical property');
// No silent Garnet recolour or radius-token (14px) substitution.
assert.ok(!css.includes('#9E1B32'), 'no Garnet recolour in pilot');
assert.ok(!/border-radius:\s*14px/.test(css), 'no radius-token substitution in pilot');

// Legacy shared definition untouched.
assert.ok(
  discoveryCss.includes(`.picker-result-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px;
  border-radius: var(--radius-md);
  background: linear-gradient(135deg, #FFFFFF, #FDF2F2);
  border: 1px solid var(--crimson-border);
  box-shadow: var(--shadow-xs);
}`),
  'legacy picker-result-card definition preserved'
);

// Exactly one pilot slot, legacy class and content/hooks kept.
assert.ok(
  discovery.includes('<div class="picker-result-card sfq-card" data-sfq-pilot="card-picker-result">'),
  'picker-result pilot slot preserved'
);
assert.equal((discovery.match(/picker-result-card/g) || []).length, 1, 'one picker-result-card source position');
assert.ok(discovery.includes('class="picker-result-cover"'), 'cover preserved');
assert.ok(discovery.includes('getBookCoverUrl(currentPick)'), 'cover source preserved');
assert.ok(discovery.includes('${ctx.escapeHtml(currentPick.title)}'), 'title preserved');
assert.ok(discovery.includes('${ctx.escapeHtml(currentPick.authorName)}'), 'author preserved');
assert.ok(discovery.includes('-webkit-line-clamp:2'), 'description clamp preserved');
assert.ok(discovery.includes('id="btn-pick-open"'), 'external open button preserved');
assert.ok(discovery.includes('const rollPick = () => {'), 'rollPick preserved');
assert.ok(discovery.includes('openBtn.disabled = !currentPick;'), 'open-button state preserved');

// No leak beyond discovery-engine.js; one CSS link; no markup in index.
let total = 0;
for (const file of readdirSync(new URL('../www/js', import.meta.url))) {
  if (!file.endsWith('.js')) continue;
  const source = readFileSync(new URL(`../www/js/${file}`, import.meta.url), 'utf8');
  const count = (source.match(/data-sfq-pilot="card-picker-result"/g) || []).length;
  total += count;
  if (file !== 'discovery-engine.js') {
    assert.equal(count, 0, `pilot leak in ${file}`);
    assert.ok(!source.includes('sfq-card'), `component leak in ${file}`);
  }
}
assert.equal(total, 1, 'exactly one picker-result pilot card');
assert.ok(!index.includes('sfq-card"'), 'no card component in index markup');
assert.equal((index.match(/sfq-card\.css/g) || []).length, 1, 'one css link');

console.log('sfq-card guard: ok (picker-result only, legacy geometry/surface/hooks preserved)');
