import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const fb = readFileSync(new URL("../www/js/firebase-config.js", import.meta.url), "utf8");
const core = readFileSync(new URL("../www/js/core-sync.js", import.meta.url), "utf8");
test("auth persists locally, explicit logout clears account cache to guest", () => {
  assert.match(fb, /initializeAuth\(app, \{ persistence: \[indexedDBLocalPersistence, browserLocalPersistence\] \}\)/);
  assert.match(fb, /removeItem\("saad_account_cache_v1"\)/);
  assert.match(fb, /saad_explicit_logout_v1/);
});
test("offline null-auth restores cached account, online null-auth is guest", () => {
  assert.match(core, /saveAccountCache/);
  assert.match(core, /loadCachedAccountIntoStore/);
  assert.match(core, /navigator\.onLine === false/);
  assert.match(core, /auth_offline_cached/);
  assert.match(core, /if \(!loadCachedAccountIntoStore\(\)\) loadGuestStateIntoStore\(\)/);
});
