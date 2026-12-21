import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const css = fs.readFileSync(new URL("../www/css/smart-banner.css", import.meta.url), "utf8");
test("hidden banner mode never hides html (reader white screen)", () => {
  assert.doesNotMatch(css, /(^|\n)\[data-banner-mode="hidden"\]\{display:none/);
  assert.ok(css.includes('.saad-header[data-banner-mode="hidden"]'));
});
