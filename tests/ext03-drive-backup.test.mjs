import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  buildBackupPackage, validateBackupPackage, smartMergePackages
} from "../www/js/modules/drive-backup-core.js";

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("ext03: drive.file only, SAF picker, guarded GMS, no token storage", () => {
  const native = read("scripts/configure-android.mjs");
  assert.match(native, /auth\/drive\.file/);
  for (const bad of ["drive.readonly", "drive.metadata"]) {
    assert.ok(!native.includes("auth/" + bad), `restricted scope ${bad}`);
  }
  assert.match(native, /ACTION_OPEN_DOCUMENT/);
  assert.match(native, /EXTRA_ALLOW_MULTIPLE/);
  assert.match(native, /suppressNextRelock\(\)/);
  assert.match(native, /GoogleApiAvailability/);
  assert.match(native, /play-services-auth/);
  assert.ok(!/google-api-services-drive|google-http-client/.test(native), "heavy Drive SDK added");
  const sync = read("www/js/modules/google-drive-sync.js");
  assert.ok(!/localStorage\.setItem\([^)]*accessToken/.test(sync), "token persisted");
  assert.match(sync, /FEATURE_GOOGLE_DRIVE_SYNC|saad-drive-settings/);
  assert.match(read("www/js/core/feature-flags.js"), /FEATURE_GOOGLE_DRIVE_SYNC: true/);
});

test("ext03: smart merge keeps newest progress and daily-max stats", () => {
  const local = buildBackupPackage({
    readingProgress: { b1: { page: 40, updatedAtMs: 2000 } },
    stats: { days: { "2026-12-20": { readingSec: 600, podcastSec: 0, pages: 5 } }, bestStreakDays: 3 },
    preferences: { appBiometricLock: true }
  });
  const remote = buildBackupPackage({
    readingProgress: { b1: { page: 10, updatedAtMs: 1000 }, b2: { page: 7, updatedAtMs: 3000 } },
    stats: { days: { "2026-12-20": { readingSec: 300, podcastSec: 900, pages: 2 } }, bestStreakDays: 8 }
  });
  const merged = smartMergePackages(local, remote);
  assert.equal(merged.readingProgress.b1.page, 40);
  assert.equal(merged.readingProgress.b2.page, 7);
  assert.equal(merged.stats.days["2026-12-20"].readingSec, 600);
  assert.equal(merged.stats.days["2026-12-20"].podcastSec, 900);
  assert.equal(merged.stats.bestStreakDays, 8);
  assert.ok(!/biometric/i.test(JSON.stringify(merged)));
  assert.equal(validateBackupPackage(local).ok, true);
  assert.equal(validateBackupPackage({ schemaVersion: 2, appId: local.appId }).ok, false);
});
