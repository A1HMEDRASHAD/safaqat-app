import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("all podcast controls: in-app media player + widget app-closed", () => {
  const native = read("scripts/configure-android.mjs");
  // Full media player inside the app: all commands advertised to system
  // surfaces (Samsung media widget, lock screen, notification, Bluetooth).
  assert.match(native, /class PodcastControlsPlayer extends ForwardingPlayer/);
  assert.match(native, /COMMAND_SEEK_TO_NEXT_MEDIA_ITEM/);
  assert.match(native, /COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM/);
  assert.match(native, /COMMAND_SEEK_BACK/);
  assert.match(native, /COMMAND_SEEK_FORWARD/);
  assert.match(native, /seekToNext\(\) \{ seekForward\(\); \}/);
  assert.match(native, /seekToPrevious\(\) \{ seekBack\(\); \}/);
  assert.match(native, /new PodcastControlsPlayer\(player\)/);
  assert.match(native, /foregroundServiceType=.mediaPlayback./);
  // Widget: controls always visible, fallback keeps all three buttons.
  assert.match(native, /boolean showControls = true;/);
  assert.doesNotMatch(native, /getShowControls\(ctx, appWidgetId\)/);
  // Every widget button loads the episode app-closed (https + offline file).
  assert.match(native, /loadLastEpisode\(ctx, c, 0, true\)/);
  assert.match(native, /loadLastEpisode\(ctx, c, delta, wasPlaying\)/);
  assert.match(native, /saad_podcast_offline/);
  assert.match(native, /loadAutoCatalog\(ctx\)/);
});
