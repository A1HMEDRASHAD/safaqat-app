import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const totp = readFileSync(new URL("../www/js/totp-ui.js", import.meta.url), "utf8");
const gate = readFileSync(new URL("../www/js/fateful-gate.js", import.meta.url), "utf8");
test("luxury verification hero + glass in totp gate and approval", () => {
  assert.match(totp, /const hero=/);
  assert.match(totp, /glassWrap/);
  assert.match(totp, /hero\("التحقق بخطوتين"/);
  assert.match(totp, /hero\("طلب دخول جديد"/);
  assert.match(totp, /radial-gradient\(circle at 32% 26%,#EC6B7E,#A3243A/);
  for (const id of ["tc","trem","tv","tpa","tem","tlo","tap-yes","tap-no"]) assert.ok(totp.includes(`id="${id}"`), id);
});
test("luxury fateful verification prompts keep ids", () => {
  assert.match(gate, /function gateHero/);
  assert.match(gate, /gateHero\(title \|\| "تأكيد رمز التحقق"/);
  assert.match(gate, /gateHero\(title \|\| "تأكيد الهوية"/);
  for (const id of ["fg-code","fg-pass","fg-ok","fg-cancel","fg-mail","fg-err"]) assert.ok(gate.includes(`id="${id}"`), id);
});
