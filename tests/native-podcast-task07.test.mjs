import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
test("task07 native podcast Media3, no double audio, prior tasks intact", () => {
  const native = read("scripts/configure-android.mjs");
  for (const m of ["SaadMediaSessionService","media3-exoplayer:1.8.0","media3-session:1.8.0",
    "media3-common:1.8.0","ExoPlayer.Builder","AUDIO_CONTENT_TYPE_SPEECH","setAudioAttributes(attrs, true)",
    "setHandleAudioBecomingNoisy(true)","WAKE_MODE_NETWORK","setSeekBackIncrementMs(15_000L)",
    "DefaultMediaNotificationProvider","saad_podcast_playback","ic_stat_saad_podcast",
    "ic_media_rewind_15","ic_media_forward_15","androidx.media3.session.MediaSessionService",
    "foregroundServiceType=\"mediaPlayback\"","podcastLoadAndPlay","podcastPlay","podcastPause",
    "podcastTogglePlay","podcastStop","podcastSeekTo","podcastSkipBy","podcastSetSpeed",
    "podcastSetSleepTimer","podcastGetState","podcastWriteOfflineChunk","podcastStateChanged",
    "podcastProgressTick","saad://continue-podcast","onTaskRemoved","applySleepTimer",
    "values-ar","values-tr","saad_podcast_channel"])
    assert.ok(native.includes(m), m);
  const mod = read("www/js/modules/native-podcast-engine.js");
  for (const m of ["media3_native","web_audio","disableWebAudio","PODCAST_STATE_CHANGED",
    "PODCAST_PROGRESS_UPDATED","uploadOfflineBlob","persistCurrentProgress"])
    assert.ok(mod.includes(m), m);
  const player = read("www/js/podcast-player.js");
  assert.ok(player.includes("NativePodcastEngine.loadAndPlay"));
  assert.ok(player.includes("if (this.nativeEngine) return; // Media3 session owns lock screen"));
  assert.ok(player.includes("new Audio()"), "web fallback preserved");
  const flags = read("www/js/core/feature-flags.js");
  assert.ok(flags.includes("task07: true") && flags.includes("FEATURE_NATIVE_PODCAST: true"));
  for (const loc of ["ar","en","tr"]) {
    const d = JSON.parse(read(`www/locales/${loc}.json`));
    assert.equal(Object.keys(d.phrases).length, 3574, loc);
  }
});
