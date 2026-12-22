import { readFileSync } from "node:fs";
import assert from "node:assert";
const s = readFileSync(new URL("../www/js/modules/stats-engine.js", import.meta.url), "utf8");
assert.ok(s.includes("FLAME_TIER_RED"), "red tiers");
assert.ok(s.includes('flameTier: current >= 100 ? 4'), "tier thresholds");
assert.ok(s.includes('"frozen"'), "frozen state");
assert.ok(s.includes("Store.stats.streakDays = summary.currentStreakDays"), "real reset");
assert.ok(!s.includes("#F97316"), "no orange flame");
console.log("flame-red-tiers 1/1");
