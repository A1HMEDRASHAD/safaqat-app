import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const settings = read("../www/js/settings-engine.js");
const library = read("../www/js/library-engine.js");
const css = read("../www/css/saad-redesign.css");
const assistant = read("../www/js/assistant.js");

test("profile PIN accepts exactly 4 digits", () => {
  assert.match(settings, /Array\.from\(\{length:4\}/);
  assert.match(settings, /input\.value\.length>=4/);
  assert.doesNotMatch(settings, /length:8|length>=8|length<8/);
  assert.match(settings, /4 أرقام فقط/);
});

test("language capsules equal in one row, count pill never wraps", () => {
  assert.match(css, /#saad-lang-row\{flex-direction:column/);
  assert.match(css, /\.saad-lang-capsules\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(css, /\.stat-pill\{white-space:nowrap;flex:none\}/);
});

test("live poses are functional, local book actions stacked full width", () => {
  assert.match(assistant, /function chatLive\(\)/);
  assert.match(assistant, /poseTimer = setTimeout/);
  assert.match(library, /btn btn-primary btn-block" id="btn-studio-read-now"/);
  assert.match(library, /btn-block" id="btn-studio-finished"/);
  assert.match(library, /grid-template-columns:1fr 1\.5fr/);
});
