import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const cfg = fs.readFileSync(new URL("../scripts/configure-android.mjs", import.meta.url), "utf8");
const web = fs.readFileSync(new URL("../www/js/modules/system-touches.js", import.meta.url), "utf8");
const flags = fs.readFileSync(new URL("../www/js/core/feature-flags.js", import.meta.url), "utf8");
const bridge = fs.readFileSync(new URL("../www/js/core/native-bridge.js", import.meta.url), "utf8");

test("task12 quick tile service, modes and Android 14 PendingIntent", () => {
  assert.match(cfg, /class SaadQuickSettingsTileService extends TileService/);
  assert.match(cfg, /BIND_QUICK_SETTINGS_TILE/);
  assert.match(cfg, /ACTIVE_TILE/);
  assert.match(cfg, /ic_qs_saad_tile/);
  assert.match(cfg, /"smart"/);
  assert.match(cfg, /continue_reading/);
  assert.match(cfg, /podcast_toggle/);
  assert.match(cfg, /startActivityAndCollapse\(pi\)/);
  assert.match(cfg, /SDK_INT >= 34/);
  assert.match(cfg, /unlockAndRun/);
  assert.match(cfg, /requestAddTileService/);
  assert.match(cfg, /requestListeningState/);
  // tile subtitle is a title only, never a cloud excerpt
  assert.doesNotMatch(cfg, /tile.*excerpt/i);
});

test("task12 process text isolated alias, sanitised and capped", () => {
  assert.match(cfg, /ProcessTextAlias/);
  assert.match(cfg, /android\.intent\.action\.PROCESS_TEXT/);
  assert.match(cfg, /ACTION_PROCESS_TEXT\.equals\(action\)/);
  assert.match(cfg, /EXTRA_PROCESS_TEXT/);
  assert.match(cfg, /2000/);
  assert.match(cfg, /wasTruncated/);
  assert.match(cfg, /consumePendingProcessText/);
  assert.match(cfg, /setComponentEnabledSetting/);
  assert.match(cfg, /DONT_KILL_APP/);
  // queued while locked, opened after unlock
  assert.match(cfg, /isCurrentlyLocked\(\)\) \{\s*\n\s*pendingProcessText = payload;/);
  assert.match(web, /gateAfterUnlock/);
});

test("task12 web card is XSS-safe and settings section exists", () => {
  assert.match(web, /textContent/);
  assert.doesNotMatch(web, /innerHTML\s*=\s*[^;]*text/);
  assert.match(web, /saad_quick_notes_v1/);
  assert.match(web, /QUOTE_SAVED/);
  assert.match(web, /search\?q=/);
  assert.match(web, /saad-system-settings/);
  assert.match(flags, /FEATURE_SYSTEM_TOUCHES: true/);
  assert.match(bridge, /completedNativeTasks: "12\/12"/);
  assert.match(cfg, /keep class com\.safaqatkitabiya\.saad\.system/);
});
