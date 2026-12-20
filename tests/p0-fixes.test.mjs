// اختبارات انحدار حزمة P0 لتطبيق SAAD والهبوط (نسخ السكربتات المستقلة + العملة الاحتياطية ج.م)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("build-native-bundle.mjs ينسخ كل السكربتات المستقلة المحمّلة في www/index.html", () => {
  const build = read("../scripts/build-native-bundle.mjs");
  const html = read("../www/index.html");
  const scripts = [...html.matchAll(/<script\s+src="\.\/js\/([^"?]+)(?:\?[^"]*)?"/g)].map((m) => m[1]);
  assert.ok(scripts.length >= 5, "وجود السكربتات المستقلة في index.html");
  for (const s of scripts) {
    assert.ok(build.includes(`"${s}"`), `يجب نسخ ${s} إلى dist-native/js`);
  }
  assert.match(build, /if \(!fs\.existsSync\(src\)\)/);
});

test("العملة الاحتياطية ج.م في الهبوط والمساعد", () => {
  for (const rel of ["../landing/app.js", "../landing/assistant.js", "../www/js/assistant.js"]) {
    const src = read(rel);
    assert.doesNotMatch(src, /\|\|\s*"ر\.س"|\+\s*" ر\.س"/, rel);
  }
});
