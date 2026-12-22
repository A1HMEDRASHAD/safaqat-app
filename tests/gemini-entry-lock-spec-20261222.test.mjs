import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../www/js/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../www/css/saad-redesign.css", import.meta.url), "utf8");
const gen = readFileSync(new URL("../scripts/configure-android.mjs", import.meta.url), "utf8");

test("Gemini entry: consent shake + error line, buttons await consent", () => {
  assert.match(app, /auth-terms-error/);
  assert.match(app, /is-shaking/);
  assert.match(app, /is-awaiting-consent/);
  assert.match(css, /saadConsentShake/);
  assert.match(css, /#7A1C2E/);
  assert.match(css, /saadEntryRise/);
});
test("Gemini lock web: halo, no duplicate taps, error + cooldown, reduced motion", () => {
  assert.match(css, /saadLockHalo/);
  assert.match(app, /if \(verifying\) return/);
  assert.match(app, /is-cooldown/);
  assert.match(css, /prefers-reduced-motion:reduce/);
});
test("Gemini lock native: halo pulse, press state, cooldown, no logo", () => {
  assert.match(gen, /pulseHalo/);
  assert.match(gen, /ANIMATOR_DURATION_SCALE/);
  assert.match(gen, /unlockCooldownUntilMs/);
  assert.match(gen, /MotionEvent\.ACTION_DOWN/);
  assert.match(gen, /saad_lock_retry/);
  assert.doesNotMatch(gen, /ImageView logo = new ImageView/);
});
