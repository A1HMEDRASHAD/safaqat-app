import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
test("task09 WorkManager downloads/reminder/storage, no exact alarm, prior tasks intact", () => {
  const native = read("scripts/configure-android.mjs");
  for (const m of ["SaadDownloadWorker extends Worker", "SaadReminderWorker extends Worker",
    "SaadDownloadActionReceiver", "SaadReminderActionReceiver", "SaadNotificationChannels",
    "saad_downloads", "saad_reading_reminders", "saad_podcast_playback",
    "FOREGROUND_SERVICE_DATA_SYNC", "SystemForegroundService", "dataSync",
    "work-runtime:2.10.0", "Range", "bytes=", "206", ".part", "65536",
    "ExistingWorkPolicy.KEEP", "NetworkType.UNMETERED", "BackoffPolicy.EXPONENTIAL",
    "saad_cloud_offline", "saad_podcast_offline", "saad_downloads_index.json",
    "updateAutoCatalogLocalPath", "saad_downloaded", "localFilePath",
    "saad_daily_reading_reminder", "saad_reading_reminder_snooze", "skipIfReadToday",
    "reminderMarkReadToday", "storageGetBreakdown", "storageClearCategory",
    "cloudBooksBytes", "podcastDownloadsBytes", "localImportedBooksBytes",
    "appCacheBytes", "deviceAvailableBytes", "StatFs",
    "downloadStart", "downloadPause", "downloadResume", "downloadCancel",
    "downloadDeleteOffline", "downloadGetQueue", "downloadProgress",
    "notificationsRequestPermission", "openSystemNotificationSettings",
    "ic_stat_saad_download", "ic_stat_saad_reminder",
    "com.safaqatkitabiya.saad.downloads.**", "com.safaqatkitabiya.saad.reminders.**",
    // prior tasks preserved
    "extends MediaLibraryService", "saveAutoCatalog", "autoChildren",
    "AUDIO_CONTENT_TYPE_SPEECH", "podcastLoadAndPlay", "enableContentShield"])
    assert.ok(native.includes(m), m);
  // Exact-alarm permissions are only ever stripped, never declared.
  assert.ok(!native.includes('"android.permission.SCHEDULE_EXACT_ALARM"'));
  assert.ok(!native.includes('"android.permission.USE_EXACT_ALARM"'));
  assert.ok(native.includes("SCHEDULE_EXACT_ALARM|USE_EXACT_ALARM"));
  // FileProvider stays local_books/share only; cloud offline never exposed.
  const fp = native.slice(native.indexOf("file_paths.xml"), native.indexOf("file_paths.xml") + 400);
  assert.ok(fp.includes("local_books") && !fp.includes("saad_cloud_offline"));
  const mod = read("www/js/modules/downloads-reminders-storage.js");
  for (const m of ["startBackgroundDownload", "FEATURE_WORKMANAGER_STORAGE",
    "READING_PROGRESS_UPDATED", "reminderMarkReadToday", "__SAAD_DOWNLOADS__",
    "wifiOnly", "storageClearCategory", "confirmClear"])
    assert.ok(mod.includes(m), m);
  assert.ok(!mod.includes("alert(") && !mod.includes("confirm("), "no native dialogs");
  const bridge = read("www/js/core/native-bridge.js");
  for (const m of ["downloadStart", "downloadGetQueue", "reminderSetConfig",
    "storageGetBreakdown", "downloads:"])
    assert.ok(bridge.includes(m), m);
  const flags = read("www/js/core/feature-flags.js");
  assert.ok(flags.includes("task09: true") && flags.includes("FEATURE_WORKMANAGER_STORAGE: true"));
  const app = read("www/js/app.js");
  assert.ok(app.includes("DownloadsRemindersStorage.init"));
  for (const loc of ["ar", "en", "tr"]) {
    const d = JSON.parse(read(`www/locales/${loc}.json`));
    assert.equal(Object.keys(d.phrases).length, 3705, loc);
    assert.ok(d.phrases["التنزيلات والإشعارات"], loc);
    assert.ok(d.phrases["غفوة 30 دقيقة"], loc);
  }
});
