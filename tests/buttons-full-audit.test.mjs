import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const app = read("www/js/app.js");
const discovery = read("www/js/discovery-engine.js");
const library = read("www/js/library-engine.js");
const reader = read("www/js/reader-engine.js");
const podcast = read("www/js/podcast-engine.js");
const player = read("www/js/podcast-player.js");
const settings = read("www/js/settings-engine.js");
const bridge = read("www/js/native-bridge.js");
const assistant = read("www/js/assistant.js");
const totp = read("www/js/totp-ui.js");
const deeplink = read("www/js/deeplink-views.js");

test("no e.currentTarget use after await in fixed handlers", () => {
  for (const src of [discovery, library, reader]) {
    assert.ok(!/await [^;]+;\s*\n\s*e\.currentTarget/.test(src), "currentTarget after await");
  }
});

test("theme preference saver is imported in app.js", () => {
  assert.match(app, /updatePreferences\s*\n\} from "\.\/core-sync\.js"/);
});

test("reader orientation + keep-awake exist and honour on/off", () => {
  assert.match(bridge, /async lockOrientation\(mode/);
  assert.match(bridge, /keepAwake\(on = true\)/);
  assert.match(bridge, /setKeepAwake\(on !== false\)/);
});

test("finished-reading captures button before confirm await", () => {
  assert.match(discovery, /#btn-detail-finished"\)\?\.addEventListener\("click", async \(e\) => \{\s*const btn = e\.currentTarget;/);
  assert.match(library, /#btn-studio-finished"\)\?\.addEventListener\("click", async \(e\) => \{\s*const btn = e\.currentTarget;/);
});

test("deeplink bundle favourite button is bound", () => {
  assert.match(deeplink, /querySelectorAll\("\[data-toggle-fav\]"\)/);
  assert.match(deeplink, /data-deeplink-retry/);
});

test("podcast stale listeners guard by route and queue skips current", () => {
  assert.match(podcast, /currentHashRoute\(\) === "episode"/);
  assert.match(podcast, /offlineToggleInFlight/);
  assert.match(player, /queue\[0\]\?\.id === this\.currentEpisode\?\.id/);
});

test("kids profile cannot escape to adult profile unguarded", () => {
  assert.match(settings, /activeProfile\?\.isKids && !target\.isKids/);
});

test("assistant quick chips render and maintenance repaints at expiry", () => {
  assert.match(assistant, /function quickChipsHtml\(\)/);
  assert.ok((assistant.match(/quickChipsHtml\(\)/g) || []).length >= 3);
  assert.match(assistant, /else paint\(\); \}, 1000\)/);
});

test("totp gate retries and clears overlay on sign-out", () => {
  assert.match(totp, /retryAt=Date\.now\(\)\+30000/);
  assert.match(totp, /data-totp-overlay/);
});

test("library import reports failures and unknown tab falls back", () => {
  assert.match(library, /failedCount/);
  assert.match(library, /includes\(requestedTab\) \? requestedTab : "reading"/);
});
