import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
const android = fs.readFileSync("scripts/configure-android.mjs", "utf8");
const engine = fs.readFileSync("www/js/modules/native-podcast-engine.js", "utf8");

// Root cause: Capacitor JS numbers arrive as Integer/Double, never Long, so
// PluginCall.getLong(name, 0L) always returned 0. Every seek, skip, resume
// start position and sleep-timer minute became 0 -> episode restarted from
// the beginning, streaming and offline (native file) alike.
test("native podcast numbers are read via callLong/getDouble, never getLong default 0", () => {
  assert.ok(android.includes("private static long callLong(PluginCall call"));
  assert.ok(android.includes("call.getDouble(name, null)"));
  for (const name of ["startPositionMs", "positionMs", "deltaMs", "minutes"]) {
    assert.ok(android.includes(`callLong(call, "${name}"`), name);
    assert.ok(!android.includes(`call.getLong("${name}"`), name);
  }
});

test("seek/skip/resume set a pending target stale ticks cannot bounce to 0", () => {
  assert.ok(engine.includes("pendingSeek = { targetSec: target"));
  assert.ok(engine.includes("pendingSeek = { targetSec: resumeTime"));
  assert.ok(engine.includes("p.currentTime = pendingSeek.targetSec"));
});
