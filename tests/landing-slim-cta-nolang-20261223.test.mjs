import test from 'node:test';import assert from 'node:assert';import fs from 'node:fs';
const css=fs.readFileSync(new URL('../landing/landing-redesign.css',import.meta.url),'utf8');
const i18n=fs.readFileSync(new URL('../landing/i18n.js',import.meta.url),'utf8');
test('hero CTA slim capsules',()=>{assert.match(css,/\.hero-cta-row \.btn-xl\{[^}]*height:52px/);assert.match(css,/border-radius:9999px!important/);});
test('no language picker injected on landing',()=>{assert.doesNotMatch(i18n,/translate\(document\.body\);injectSwitcher\(\)/);});
