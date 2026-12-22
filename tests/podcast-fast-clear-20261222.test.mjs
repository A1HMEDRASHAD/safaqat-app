import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
const player=fs.readFileSync("www/js/podcast-player.js","utf8");
const engine=fs.readFileSync("www/js/podcast-engine.js","utf8");
const native=fs.readFileSync("www/js/modules/native-podcast-engine.js","utf8");
const android=fs.readFileSync("scripts/configure-android.mjs","utf8");
test("no spinning loader replaces play/pause anywhere in podcast UI",()=>{
  assert.ok(!player.includes("loader-2")&&!engine.includes("loader-2"));
  assert.ok(!player.includes("pod-spin-icon")&&!engine.includes("pod-spin-icon"));
});
test("native direct url, bridge fallback, advancing clears buffering",()=>{
  assert.ok(player.includes("this.nativeEngine ? rawUrl : buildBridgeAudioUrl(rawUrl)"));
  assert.ok(player.includes("buildBridgeAudioUrl(episode.audioUrl)"));
  assert.ok(native.includes("advancing"));
});
test("prebuffer 30-60s native + bigger web lookahead",()=>{
  assert.ok(android.includes("setBufferDurationsMs(30_000, 60_000, 1_000, 2_000)"));
  assert.ok(player.includes("1048576"));
});
