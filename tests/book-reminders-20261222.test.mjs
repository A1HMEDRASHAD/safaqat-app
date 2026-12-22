import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("per-book reading reminders: sheet, settings list, native chains", () => {
  const mod = read("www/js/modules/downloads-reminders-storage.js");
  assert.match(mod, /export function openBookReminderSheet/);
  assert.match(mod, /saad_book_reminders_v1/);
  assert.match(mod, /bookRemindersSetConfig/);
  assert.match(mod, /data-book-reminder-remove/);
  assert.match(mod, /reminderMarkReadToday\(title, bookId\)/);

  const discovery = read("www/js/discovery-engine.js");
  assert.match(discovery, /id="btn-detail-reminder"/);
  assert.match(discovery, /openBookReminderSheet\(\{ id: book\.id/);

  const library = read("www/js/library-engine.js");
  assert.match(library, /id="btn-studio-reminder"/);
  assert.match(library, /origin: "local_device"/);

  const bridge = read("www/js/core/native-bridge.js");
  assert.match(bridge, /bookRemindersSetConfig/);

  const native = read("scripts/configure-android.mjs");
  assert.match(native, /scheduleBookReminders/);
  assert.match(native, /saad_book_reminder_/);
  assert.match(native, /saad:\/\/book\//);
  assert.match(native, /saad:\/\/local-book\//);
  assert.match(native, /bookReadToday/);
  assert.doesNotMatch(native, /SCHEDULE_EXACT_ALARM.*book/i);
});
