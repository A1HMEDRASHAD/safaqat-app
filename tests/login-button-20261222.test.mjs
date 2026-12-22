import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
test("settings categories do not reference removed stats card (login/logout buttons stay wired)", () => {
  const s = read("www/js/settings-engine.js");
  assert.doesNotMatch(s, /if \(stats\) stats\.after/);
  assert.match(s, /account\?\.after\(catList\);/);
  // organize runs before handlers are bound; it must not throw
  assert.ok(s.indexOf("organizeSettingsCategories(container, activeProfile);") < s.indexOf('querySelector("#btn-set-login")'));
  assert.match(s, /querySelector\("#btn-set-login"\)\?\.addEventListener\("click", \(\) => ctx\.promptLogin\(\)\)/);
  assert.match(s, /querySelector\("#btn-set-logout"\)\?\.addEventListener\("click"/);
});
