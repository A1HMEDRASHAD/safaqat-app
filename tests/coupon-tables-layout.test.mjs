import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const css = fs.readFileSync("www/css/saad-redesign.css", "utf8");
const discoveryJs = fs.readFileSync("www/js/discovery-engine.js", "utf8");
const readerJs = fs.readFileSync("www/js/reader-engine.js", "utf8");
const settingsJs = fs.readFileSync("www/js/settings-engine.js", "utf8");

test("SAAD fair-space CSS rules prevent buttons beside inputs from shrinking or wrapping", () => {
  assert.match(css, /\.input-action-row\s*\{[^}]*display:\s*flex;/s);
  assert.match(css, /\.input-action-row\s*>\s*\.field-input[^{]*\{[^}]*flex:\s*1 1 0%;[^}]*width:\s*auto;[^}]*min-width:\s*0;/s);
  assert.match(css, /\.input-action-row\s*>\s*\.btn[^{]*\{[^}]*flex:\s*0 0 auto;[^}]*white-space:\s*nowrap;/s);
  assert.match(css, /\.value-action-row\s*>\s*\.btn[^{]*\{[^}]*flex:\s*0 0 auto;[^}]*white-space:\s*nowrap;/s);
});

test("SAAD new-shelf form, in-book search bar, and device revoke row use fair-space classes", () => {
  assert.match(discoveryJs, /<form id="form-new-shelf" class="input-action-row">/);
  assert.match(readerJs, /<div class="input-action-row">\s*<input type="search" id="reader-search-input"/);
  assert.match(settingsJs, /<div class="value-action-row">[\s\S]*?data-revoke-device=/);
  // Existing handlers remain intact
  assert.match(discoveryJs, /#form-new-shelf/);
  assert.match(readerJs, /#reader-search-input/);
  assert.match(readerJs, /btn-reader-run-search/);
});
