import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const eng = readFileSync(new URL("../www/js/modules/stats-engine.js", import.meta.url), "utf8");

test("flame sits inside the banner middle, no capsule", () => {
  assert.match(eng, /querySelector\("\.saad-header \.header-inner"\)/);
  assert.match(eng, /insertBefore\(chip, actions\)/);
  assert.doesNotMatch(eng, /greeting-strip \.greeting-top/);
  const fn = eng.slice(eng.indexOf("function renderHomeFlame"), eng.indexOf("export const StatsEngine"));
  assert.match(fn, /background:transparent/);
  assert.match(fn, /border:0/);
  assert.match(fn, /box-shadow:none/);
  assert.doesNotMatch(fn, /border-radius:999px/);
  assert.match(fn, /flex-direction:column/);
  assert.match(fn, /saad-flame-lit/);
  assert.match(fn, /summary\.goalPercent/);
  assert.match(fn, /SaadNavigate\?\.\("stats"\)/);
});
