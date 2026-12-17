import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const css = readFileSync(new URL('../www/css/sfq-skeleton.css', import.meta.url), 'utf8');
const legacy = readFileSync(new URL('../www/css/saad-app.css', import.meta.url), 'utf8');
const app = readFileSync(new URL('../www/js/app.js', import.meta.url), 'utf8');
const index = readFileSync(new URL('../www/index.html', import.meta.url), 'utf8');

// Legacy appearance and shimmer preserved exactly.
for (const value of [
  'position: relative',
  'overflow: hidden',
  'background: #ECE5DE',
  'border-radius: var(--radius-sm)',
  'transform: translateX(100%)',
  'linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.56), transparent)',
  'animation: sfqSkeletonShimmer 1.35s infinite',
  'transform: translateX(-100%)'
]) {
  assert.ok(css.includes(value), `missing preserved value: ${value}`);
  assert.ok(legacy.includes(value.replace('sfqSkeletonShimmer', 'skeletonShimmer')), `legacy source missing: ${value}`);
}
assert.ok(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.sfq-skeleton::after\s*\{\s*animation:\s*none;/.test(css), 'reduced motion disables shimmer');
assert.ok(!/(margin|padding|border)-(left|right)\s*:/.test(css), 'physical property');

// Exactly four pilot lines, all in the official-page loader in app.js.
let total = 0;
for (const file of readdirSync(new URL('../www/js', import.meta.url))) {
  if (!file.endsWith('.js')) continue;
  const source = readFileSync(new URL(`../www/js/${file}`, import.meta.url), 'utf8');
  const count = (source.match(/data-sfq-pilot="skeleton-official-page"/g) || []).length;
  total += count;
  if (file !== 'app.js') {
    assert.equal(count, 0, `pilot leak in ${file}`);
    assert.ok(!source.includes('sfq-skeleton'), `component leak in ${file}`);
  }
}
assert.equal(total, 4, 'exactly four official-page skeleton lines');
assert.ok(!index.includes('sfq-skeleton"'), 'no skeleton component in index markup');
assert.equal((index.match(/sfq-skeleton\.css/g) || []).length, 1, 'one css link');

const start = app.indexOf('export async function openOfficialPage');
const end = app.indexOf('const data = await fetchOfficialPage', start);
assert.ok(start >= 0 && end > start, 'official page loader found');
const slot = app.slice(start, end);
const lines = [...slot.matchAll(/<div class="skeleton sfq-skeleton" data-sfq-pilot="skeleton-official-page" style="height:(\d+)px;width:(\d+)%;"><\/div>/g)]
  .map((match) => [Number(match[1]), Number(match[2])]);
assert.deepEqual(lines, [[18, 70], [14, 100], [14, 92], [14, 85]], 'legacy dimensions preserved in order');

console.log('sfq-skeleton guard: ok (4 official-page lines)');
