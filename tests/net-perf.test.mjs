import assert from "node:assert";
import {
  connectionProfile, bookChunkSize, bookChunkConcurrency,
  readerRangeChunkSize, retryDelayMs, isTransientError, withRetry, ByteChunkCache
} from "../www/js/net-perf.js";

assert.equal(connectionProfile({ effectiveType: "2g" }).tier, "slow");
assert.equal(connectionProfile({ effectiveType: "4g", saveData: true }).tier, "slow");
assert.equal(connectionProfile({ effectiveType: "3g" }).tier, "medium");
assert.equal(connectionProfile({ effectiveType: "4g", downlink: 10 }).tier, "fast");
assert.equal(connectionProfile(null).tier, "fast");
assert.ok(bookChunkSize("slow") < bookChunkSize("fast"));
assert.equal(bookChunkConcurrency("slow"), 1);
assert.equal(bookChunkConcurrency("fast"), 3);
assert.ok(readerRangeChunkSize("slow") < readerRangeChunkSize("fast"));
assert.ok(retryDelayMs(3, () => 0.5) > retryDelayMs(0, () => 0.5));
assert.equal(isTransientError({ status: 403 }), false);
assert.equal(isTransientError({ status: 503 }), true);
assert.equal(isTransientError(new Error("net")), true);

// withRetry: ينجح بعد فشلين عابرين، ولا يعيد خطأ صلاحية
let calls = 0;
const ok = await withRetry(async () => { calls++; if (calls < 3) throw new Error("net"); return 7; }, { retries: 4 });
assert.equal(ok, 7); assert.equal(calls, 3);
calls = 0;
await assert.rejects(withRetry(async () => { calls++; const e = new Error("x"); e.status = 403; throw e; }, { retries: 4 }));
assert.equal(calls, 1);

// LRU: يطرد الأقدم عند تجاوز السقف
const cache = new ByteChunkCache(10);
cache.set("a", new Uint8Array(6));
cache.set("b", new Uint8Array(6));
assert.equal(cache.get("a"), null);
assert.equal(cache.get("b").byteLength, 6);
console.log("net-perf tests passed");
