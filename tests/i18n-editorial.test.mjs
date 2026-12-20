import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const i18n = readFileSync(new URL("../www/js/i18n.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../www/css/editorial-sanctuary.css", import.meta.url), "utf8");
const html = readFileSync(new URL("../www/index.html", import.meta.url), "utf8");
test("three interface languages, settings-only switcher", () => {
  for (const l of ['"ar"', '"en"', '"tr"']) assert.ok(i18n.includes(l));
  assert.ok(i18n.includes('location.hash.indexOf("settings")'));
  assert.ok(i18n.includes("saad-lang"));
  assert.ok(i18n.includes('l==="ar"?"rtl":"ltr"'));
  assert.ok(html.includes("i18n.js"));
});
test("editorial sanctuary identity", () => {
  assert.ok(css.includes("#C4324B"));
  assert.ok(css.includes("--card-solid"));
  assert.ok(css.includes("backdrop-filter:none"));
  assert.ok(html.includes("editorial-sanctuary.css"));
});
