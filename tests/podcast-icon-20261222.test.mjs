import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
test("podcast icon (screenshot glyph) everywhere podcast is represented", () => {
  const app = read("www/js/app.js");
  assert.match(app, /id: "podcast",\s*\n\s*icon: "podcast"/); // bottom bar
  for (const f of ["www/js/app.js","www/js/discovery-engine.js","www/js/library-engine.js","www/js/podcast-engine.js","www/js/podcast-player.js","landing/index.html"]) {
    assert.doesNotMatch(read(f), /headphones/, f);
  }
  const engine = read("www/js/podcast-engine.js");
  assert.doesNotMatch(engine, /data-lucide="(radio|disc-3)"/);
  assert.ok((engine.match(/data-lucide="podcast"/g) || []).length >= 10);
});
test("native podcast icons use same glyph (widget, shortcut, notification)", () => {
  const cfg = read("scripts/configure-android.mjs");
  assert.ok((cfg.match(/M16\.85,18\.58a9,9/g) || []).length >= 3);
});
