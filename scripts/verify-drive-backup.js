#!/usr/bin/env node
/* Ext-03 verification: drive.file is the ONLY Drive scope in the code,
   smart merge loses nothing, corrupt packages are rejected, and the
   backup package carries no raw cloud links or biometric state. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildBackupPackage, validateBackupPackage, smartMergePackages,
  replaceFromPackage, DRIVE_SCOPE
} from "../www/js/modules/drive-backup-core.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const fail = (m) => { failures++; console.error("FAIL:", m); };
const ok = (cond, m) => { if (!cond) fail(m); };

/* --- scope scan (restricted names built dynamically so this file
       does not flag itself) --- */
const restricted = ["drive", "drive.readonly", "drive.metadata.readonly", "drive.metadata"]
  .map((s) => "auth/" + s + '"');
const scanRoots = [path.join(ROOT, "www/js"), path.join(ROOT, "scripts")];
let scopeHits = 0;
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    if (!/\.(js|mjs)$/.test(e.name) || e.name === "locales-en.js") continue;
    if (p === fileURLToPath(import.meta.url)) continue;
    const text = fs.readFileSync(p, "utf8");
    for (const bad of restricted) if (text.includes(bad)) fail(`restricted Drive scope ${bad} in ${path.relative(ROOT, p)}`);
    scopeHits += (text.match(/auth\/drive\.file/g) || []).length;
  }
};
scanRoots.forEach(walk);
ok(scopeHits >= 2, "drive.file scope not found in native + core code");
ok(DRIVE_SCOPE.endsWith("auth/drive.file"), "DRIVE_SCOPE constant is not drive.file");

/* --- package hygiene --- */
const local = buildBackupPackage({
  readingProgress: { b1: { page: 40, percent: 40, updatedAtMs: 1000, title: "Local" },
    local_x: { sha256: "a".repeat(64), title: "Mine", format: "pdf", page: 5, updatedAtMs: 500 } },
  bookmarksAndQuotes: [{ id: "m1", text: "quote one", bookId: "b1" }],
  quickNotes: [{ id: "n1", text: "note one" }],
  podcastSubscriptions: [{ title: "Show", feedUrl: "https://example.com/feed.xml" }],
  podcastProgress: { e1: { positionMs: 60000, durationMs: 120000, updatedAtMs: 1000 } },
  stats: { days: { "2026-12-20": { readingSec: 600, podcastSec: 300, pages: 10 },
                   "2026-12-21": { readingSec: 120, podcastSec: 0, pages: 2 } },
           dailyGoalMinutes: 20, bestStreakDays: 4, freezesAvailable: 1 },
  preferences: { appTheme: "dark", readerFontSize: 19, appBiometricLock: true, accessToken: "x" }
});
const localText = JSON.stringify(local);
ok(!/biometric/i.test(localText), "biometric state leaked into backup");
ok(!/accessToken/.test(localText), "token leaked into backup");
ok(validateBackupPackage(local).ok, "own package does not validate");

const remote = buildBackupPackage({
  readingProgress: { b1: { page: 25, percent: 25, updatedAtMs: 500 },
                     b2: { page: 90, percent: 90, updatedAtMs: 2000 } },
  bookmarksAndQuotes: [{ id: "m1", text: "quote one", bookId: "b1" },
                       { id: "m2", text: "quote two", bookId: "b2" }],
  quickNotes: [{ id: "n2", text: "note two" }],
  podcastSubscriptions: [{ title: "Show", feedUrl: "https://example.com/feed.xml/" },
                         { title: "Other", feedUrl: "https://example.org/rss" }],
  podcastProgress: { e1: { positionMs: 90000, durationMs: 120000, updatedAtMs: 3000 } },
  stats: { days: { "2026-12-20": { readingSec: 300, podcastSec: 900, pages: 4 },
                   "2026-12-22": { readingSec: 1800, podcastSec: 0, pages: 30 } },
           dailyGoalMinutes: 30, bestStreakDays: 9, freezesAvailable: 2,
           frozenDays: ["2026-12-19"] },
  preferences: { appTheme: "light", readerFontSize: 17 }
});

/* --- smart merge --- */
const merged = smartMergePackages(local, remote);
ok(merged.readingProgress.b1.page === 40, "newer local progress lost");
ok(merged.readingProgress.b2.page === 90, "remote-only progress missing");
ok(merged.readingProgress.local_x.sha256 === "a".repeat(64), "local fingerprint progress lost");
ok(merged.podcasts.progress.e1.positionMs === 90000, "newer podcast position lost");
ok(merged.bookmarksAndQuotes.length === 2, "quotes duplicated or lost");
ok(merged.quickNotes.length === 2, "quick notes duplicated or lost");
ok(merged.podcasts.subscriptions.length === 2, "subscriptions duplicated or lost");
ok(merged.stats.days["2026-12-20"].readingSec === 600, "stats daily max (reading) wrong");
ok(merged.stats.days["2026-12-20"].podcastSec === 900, "stats daily max (podcast) wrong");
ok(merged.stats.days["2026-12-20"].pages === 10, "stats daily max (pages) wrong");
ok(merged.stats.days["2026-12-22"].readingSec === 1800, "remote-only stats day missing");
ok(merged.stats.bestStreakDays === 9, "best streak not the maximum");
ok(merged.stats.frozenDays.includes("2026-12-19"), "frozen day lost");
ok(merged.preferences.appTheme === "dark", "local preference should win");
ok(!/biometric/i.test(JSON.stringify(merged)), "biometric state in merged result");

/* --- replace + rejection --- */
const replaced = replaceFromPackage(remote);
ok(replaced.readingProgress.b1.page === 25 && !replaced.readingProgress.local_x,
  "replace mode should take remote as-is");
ok(!validateBackupPackage(null).ok, "null package accepted");
ok(!validateBackupPackage({ schemaVersion: 99, appId: local.appId }).ok, "future schema accepted");
ok(!validateBackupPackage({ schemaVersion: 1, appId: "com.other.app" }).ok, "foreign app accepted");
const poisoned = JSON.parse(JSON.stringify(local));
poisoned.readingProgress.b1.title = "https://x.r2.dev/book.pdf";
ok(!validateBackupPackage(poisoned).ok, "raw cloud link accepted");
const locky = JSON.parse(JSON.stringify(local));
locky.preferences = { biometricLockEnabled: true };
ok(!validateBackupPackage(locky).ok, "biometric lock state accepted");

if (failures) { console.error(`verify-drive-backup: ${failures} failure(s)`); process.exit(1); }
console.log("verify-drive-backup: OK — drive.file only, smart merge lossless, corrupt rejected");
