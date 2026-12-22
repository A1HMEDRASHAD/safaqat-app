/* Task 9: background downloads + reading reminder + storage manager (web).
   Existing in-app resumable encrypted downloads stay as they are; on
   Android this layer hands downloads to WorkManager so they continue
   with the app closed, and adds the settings sections. On web preview
   everything degrades honestly (prefs saved, native calls no-op). */
import { AppEventBus, APP_EVENTS } from "../core/event-bus.js";
import { NativeAndroidBridge } from "../core/native-bridge.js";
import { isFeatureEnabled } from "../core/feature-flags.js";

export const DL_MSG = {
  section: "التنزيلات والإشعارات",
  wifiOnly: "التنزيل عبر الواي فاي فقط",
  reminder: "تذكير ورد القراءة اليومي",
  reminderTime: "وقت التذكير",
  skipIfRead: "تخطّي التذكير إذا قرأت اليوم",
  channelSettings: "إعدادات قنوات الإشعارات في أندرويد",
  storage: "إدارة مساحة التخزين",
  cloudOffline: "كتب السحابة أوفلاين",
  podcastOffline: "حلقات البودكاست المحمّلة",
  localBooks: "كتب الجهاز المستوردة",
  cache: "ذاكرة التخزين المؤقت",
  deviceFree: "المساحة المتبقية في الهاتف",
  clearCache: "حذف الكاش",
  clearPodcast: "حذف حلقات البودكاست المحمّلة",
  clearCloud: "حذف نسخ كتب السحابة أوفلاين",
  confirmClear: "متأكد؟ اضغط مجدداً للتأكيد",
  cleaned: "تم التنظيف",
  downloadDone: "اكتمل التنزيل",
  downloadFailed: "تعذر إكمال التنزيل، سيُستأنف لاحقاً",
  pause: "إيقاف مؤقت",
  resume: "استئناف",
  cancel: "إلغاء",
  deleteOffline: "حذف أوفلاين",
  queueEmpty: "لا تنزيلات بالخلفية حالياً",
  reminderSaved: "حُفظ تذكير ورد القراءة",
  bookReminder: "ذكّرني بقراءة هذا الكتاب",
  bookReminderTitle: "تذكير قراءة هذا الكتاب",
  bookReminders: "تذكيرات كتبي",
  bookReminderEveryDay: "كل يوم",
  bookReminderDays: "أيام التذكير",
  bookReminderSkip: "تخطّي التذكير إذا قرأت هذا الكتاب اليوم",
  bookReminderSave: "حفظ التذكير",
  bookReminderDelete: "حذف التذكير",
  bookReminderSaved: "حُفظ تذكير هذا الكتاب",
  bookReminderDeleted: "حُذف تذكير هذا الكتاب",
  bookReminderNone: "لا تذكيرات لكتب محددة بعد — افتح أي كتاب واضغط الجرس"
};

const PREFS_KEY = "saad_downloads_reminders_v1";
const BOOK_REMINDERS_KEY = "saad_book_reminders_v1";
const DAY_LABELS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
let ctx = null;
let queue = [];
let reminder = { enabled: false, hour: 21, minute: 30, daysOfWeek: "0,1,2,3,4,5,6", skipIfReadToday: true };
let storage = null;
let started = false;

function prefs() {
  try { return JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") || {}; }
  catch (_) { return {}; }
}
function savePrefs(patch) {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify({ ...prefs(), ...patch })); } catch (_) {}
}
function enabled() {
  try { return isFeatureEnabled("FEATURE_WORKMANAGER_STORAGE"); } catch (_) { return false; }
}
function isNative() {
  try { return window.Capacitor?.isNativePlatform?.() === true; } catch (_) { return false; }
}
function publish() {
  if (typeof window !== "undefined") {
    window.__SAAD_DOWNLOADS__ = {
      engine: isNative() ? "workmanager" : "web_fallback",
      activeDownloads: queue.filter((q) => ["queued", "downloading"].includes(q.status)).length,
      completedDownloads: queue.filter((q) => q.status === "completed").length,
      reminder: { ...reminder },
      bookReminders: listBookReminders(),
      storage
    };
  }
}
function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return v + " B";
  if (v < 1024 ** 2) return (v / 1024).toFixed(1) + " KB";
  if (v < 1024 ** 3) return (v / 1024 ** 2).toFixed(1) + " MB";
  return (v / 1024 ** 3).toFixed(2) + " GB";
}
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* Hand a download to WorkManager on Android. Returns {fallback:true} on
   web so the existing in-app resumable download runs unchanged. Cloud
   books are link-only protected: the raw file URL goes to the native
   worker over the bridge, never to a share sheet or copyable link. */
export async function startBackgroundDownload(item = {}) {
  if (!enabled() || !isNative()) return { fallback: true };
  const type = item.type === "podcast_episode" ? "podcast_episode" : "cloud_book";
  await NativeAndroidBridge.notificationsRequestPermission().catch(() => null);
  const res = await NativeAndroidBridge.downloadStart({
    id: String(item.id || ""),
    type,
    origin: type === "cloud_book" ? "safaqat_cloud" : "podcast",
    title: item.title || "",
    showTitle: item.showTitle || "",
    url: item.url || "",
    fileExt: item.fileExt || "",
    coverUrl: item.coverUrl || "",
    headers: item.headers ? JSON.stringify(item.headers) : "",
    wifiOnly: prefs().wifiOnly === true
  }).catch(() => null);
  await refreshQueue();
  return res ? { fallback: false, ...res } : { fallback: true };
}

export async function refreshQueue() {
  const res = await NativeAndroidBridge.downloadGetQueue().catch(() => null);
  queue = Array.isArray(res?.items) ? res.items : queue;
  publish();
  renderQueue();
  return queue;
}
async function refreshStorage() {
  storage = await NativeAndroidBridge.storageGetBreakdown().catch(() => null) || storage;
  publish();
  renderStorage();
  return storage;
}
async function refreshReminder() {
  const cfg = await NativeAndroidBridge.reminderGetConfig().catch(() => null);
  if (cfg && typeof cfg === "object") reminder = { ...reminder, ...cfg };
  else reminder = { ...reminder, ...(prefs().reminder || {}) };
  publish();
  return reminder;
}
async function saveReminder(patch) {
  reminder = { ...reminder, ...patch };
  savePrefs({ reminder });
  if (reminder.enabled) await NativeAndroidBridge.notificationsRequestPermission().catch(() => null);
  const res = await NativeAndroidBridge.reminderSetConfig(reminder).catch(() => null);
  publish();
  if (!isNative() || res) ctx?.showToast?.(DL_MSG.reminderSaved, "success");
  else ctx?.showToast?.(DL_MSG.downloadFailed, "danger");
}

/* Per-book reading reminders: user picks a specific book + daily time
   (and optional days). Stored on-device; on Android each book gets its
   own WorkManager chain (no exact alarm), tap opens that book. */
function loadBookReminders() {
  try {
    const raw = JSON.parse(localStorage.getItem(BOOK_REMINDERS_KEY) || "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch (_) { return {}; }
}
function storeBookReminders(map) {
  try { localStorage.setItem(BOOK_REMINDERS_KEY, JSON.stringify(map)); } catch (_) {}
}
export function listBookReminders() {
  return Object.values(loadBookReminders())
    .filter((r) => r && r.bookId)
    .sort((a, b) => (a.hour * 60 + a.minute) - (b.hour * 60 + b.minute));
}
export function getBookReminder(bookId) {
  return loadBookReminders()[String(bookId || "")] || null;
}
async function syncBookRemindersNative() {
  const list = listBookReminders();
  if (list.some((r) => r.enabled))
    await NativeAndroidBridge.notificationsRequestPermission().catch(() => null);
  return NativeAndroidBridge.bookRemindersSetConfig(list).catch(() => null);
}
export async function setBookReminder(input = {}) {
  const bookId = String(input.bookId || "").trim();
  if (!bookId) return null;
  const days = String(input.daysOfWeek || "0,1,2,3,4,5,6")
    .split(",").map((d) => Number(d)).filter((d) => d >= 0 && d <= 6);
  const entry = {
    bookId,
    title: String(input.title || "").trim(),
    origin: input.origin === "local_device" ? "local_device" : "safaqat_cloud",
    enabled: input.enabled !== false,
    hour: Math.max(0, Math.min(23, Number(input.hour) || 0)),
    minute: Math.max(0, Math.min(59, Number(input.minute) || 0)),
    daysOfWeek: (days.length ? [...new Set(days)] : [0, 1, 2, 3, 4, 5, 6]).join(","),
    skipIfReadToday: input.skipIfReadToday !== false
  };
  const map = loadBookReminders();
  map[bookId] = entry;
  storeBookReminders(map);
  const res = await syncBookRemindersNative();
  publish();
  return { entry, native: res };
}
export async function removeBookReminder(bookId) {
  const map = loadBookReminders();
  delete map[String(bookId || "")];
  storeBookReminders(map);
  await syncBookRemindersNative();
  publish();
}
export function openBookReminderSheet(book = {}, appCtx = ctx, onDone = null) {
  const c = appCtx || ctx;
  if (!c?.openSheet || !book.id) return;
  const existing = getBookReminder(book.id);
  const hour = existing?.hour ?? 21;
  const minute = existing?.minute ?? 0;
  const time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  const selected = new Set(String(existing?.daysOfWeek || "0,1,2,3,4,5,6").split(",").map(Number));
  const slot = c.openSheet({
    title: DL_MSG.bookReminderTitle,
    icon: "bell-ring",
    bodyHtml: `
      <p class="dir-auto" style="margin:0 0 14px;font-weight:700">${esc(book.title || "")}</p>
      <label style="display:flex;justify-content:space-between;align-items:center;min-height:48px">
        <span>${DL_MSG.reminderTime}</span>
        <input type="time" id="saad-book-reminder-time" class="field-input" value="${time}" style="min-height:44px;width:auto">
      </label>
      <p style="margin:14px 0 8px;opacity:.8">${DL_MSG.bookReminderDays}</p>
      <div style="display:flex;flex-wrap:wrap;gap:8px" id="saad-book-reminder-days">
        ${DAY_LABELS.map((label, d) => `
          <button type="button" class="filter-chip chip-compact ${selected.has(d) ? "active" : ""}"
            data-book-reminder-day="${d}" aria-pressed="${selected.has(d)}" style="min-height:44px">${label}</button>`).join("")}
      </div>
      <label style="display:flex;justify-content:space-between;align-items:center;min-height:48px;margin-top:10px">
        <span>${DL_MSG.bookReminderSkip}</span>
        <input type="checkbox" id="saad-book-reminder-skip" ${existing?.skipIfReadToday === false ? "" : "checked"}
          style="width:24px;height:24px;accent-color:#C4324B">
      </label>
      <button type="button" class="btn btn-primary btn-block" id="saad-book-reminder-save" style="min-height:48px;margin-top:12px">
        <i data-lucide="bell-ring"></i><span>${DL_MSG.bookReminderSave}</span>
      </button>
      ${existing ? `<button type="button" class="btn btn-danger-soft btn-block" id="saad-book-reminder-delete" style="min-height:48px;margin-top:8px">
        <i data-lucide="trash-2"></i><span>${DL_MSG.bookReminderDelete}</span>
      </button>` : ""}`
  });
  const root = slot || document;
  c.refreshIcons?.(root);
  root.querySelectorAll?.("[data-book-reminder-day]").forEach((chip) =>
    chip.addEventListener("click", () => {
      const d = Number(chip.dataset.bookReminderDay);
      if (selected.has(d) && selected.size > 1) selected.delete(d);
      else selected.add(d);
      chip.classList.toggle("active", selected.has(d));
      chip.setAttribute("aria-pressed", String(selected.has(d)));
    }));
  root.querySelector?.("#saad-book-reminder-save")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const [h, m] = String(root.querySelector("#saad-book-reminder-time")?.value || "21:00").split(":").map(Number);
    const result = await setBookReminder({
      bookId: book.id, title: book.title || "", origin: book.origin,
      hour: h || 0, minute: m || 0,
      daysOfWeek: [...selected].sort().join(","),
      skipIfReadToday: root.querySelector("#saad-book-reminder-skip")?.checked !== false
    });
    c.closeSheet?.();
    if (!isNative() || result?.native) c.showToast?.(DL_MSG.bookReminderSaved, "success");
    else c.showToast?.(DL_MSG.downloadFailed, "danger");
    onDone?.(result?.entry || null);
  });
  root.querySelector?.("#saad-book-reminder-delete")?.addEventListener("click", async () => {
    await removeBookReminder(book.id);
    c.closeSheet?.();
    c.showToast?.(DL_MSG.bookReminderDeleted, "success");
    onDone?.(null);
  });
}
function bookRemindersHtml() {
  const list = listBookReminders();
  if (!list.length) return `<p style="opacity:.75">${DL_MSG.bookReminderNone}</p>`;
  return list.map((r) => {
    const time = `${String(r.hour).padStart(2, "0")}:${String(r.minute).padStart(2, "0")}`;
    const days = String(r.daysOfWeek || "").split(",").filter(Boolean);
    const daysLabel = days.length >= 7 ? DL_MSG.bookReminderEveryDay
      : days.map((d) => DAY_LABELS[Number(d)] || "").filter(Boolean).join("، ");
    return `<div style="display:flex;align-items:center;gap:8px;padding:8px 0;border-top:1px solid var(--border,rgba(128,128,128,.25))" data-book-reminder-row="${esc(r.bookId)}">
      <div style="flex:1;min-width:0">
        <div class="dir-auto" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(r.title || r.bookId)}</div>
        <div style="opacity:.75;font-size:.85em">${time} · ${esc(daysLabel)}</div>
      </div>
      <button type="button" class="btn btn-ghost btn-sm" data-book-reminder-remove="${esc(r.bookId)}" style="min-height:44px">${DL_MSG.bookReminderDelete}</button>
    </div>`;
  }).join("");
}

function queueHtml() {
  if (!queue.length) return `<p style="opacity:.75">${DL_MSG.queueEmpty}</p>`;
  return queue.map((q) => `
    <div style="display:flex;align-items:center;gap:8px;padding:8px 0;border-top:1px solid var(--border,rgba(128,128,128,.25))">
      <div style="flex:1;min-width:0">
        <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(q.title || q.id)}</div>
        <div style="opacity:.75;font-size:.85em">${esc(q.status)} · ${Number(q.progressPercent) || 0}% · ${fmtBytes(q.downloadedBytes)}</div>
        <div style="height:6px;border-radius:3px;background:rgba(128,128,128,.3);margin-top:4px">
          <div style="height:100%;border-radius:3px;background:#C4324B;width:${Math.min(100, Number(q.progressPercent) || 0)}%"></div>
        </div>
      </div>
      ${q.status === "downloading" || q.status === "queued"
        ? `<button type="button" class="btn btn-ghost btn-sm" data-dl-pause="${esc(q.id)}" style="min-height:44px">${DL_MSG.pause}</button>` : ""}
      ${q.status === "paused" || q.status === "failed" || q.status === "cancelled"
        ? `<button type="button" class="btn btn-soft btn-sm" data-dl-resume="${esc(q.id)}" style="min-height:44px">${DL_MSG.resume}</button>` : ""}
      ${q.status !== "completed"
        ? `<button type="button" class="btn btn-ghost btn-sm" data-dl-cancel="${esc(q.id)}" style="min-height:44px">${DL_MSG.cancel}</button>` : ""}
      ${q.status === "completed"
        ? `<button type="button" class="btn btn-danger-soft btn-sm" data-dl-delete="${esc(q.id)}" style="min-height:44px">${DL_MSG.deleteOffline}</button>` : ""}
    </div>`).join("");
}
function renderQueue() {
  const host = document.getElementById("saad-dl-queue");
  if (host) host.innerHTML = queueHtml();
}
function storageHtml() {
  if (!storage) return "";
  const rows = [
    [DL_MSG.cloudOffline, storage.cloudBooksBytes, storage.cloudBooksCount],
    [DL_MSG.podcastOffline, storage.podcastDownloadsBytes, storage.podcastDownloadsCount],
    [DL_MSG.localBooks, storage.localImportedBooksBytes, storage.localImportedBooksCount],
    [DL_MSG.cache, storage.appCacheBytes, null],
    [DL_MSG.deviceFree, storage.deviceAvailableBytes, null]
  ];
  const total = Math.max(1, Number(storage.totalAppContentBytes) || 1);
  const colors = ["#C4324B", "#E07A5F", "#81B29A", "#F2CC8F", "transparent"];
  const bar = rows.slice(0, 4).map((r, i) =>
    `<span style="display:block;height:100%;background:${colors[i]};width:${Math.min(100, (Number(r[1]) || 0) * 100 / total)}%"></span>`).join("");
  return `<div style="display:flex;height:10px;border-radius:5px;overflow:hidden;background:rgba(128,128,128,.25)">${bar}</div>`
    + rows.map((r) => `<div style="display:flex;justify-content:space-between;padding:6px 0">
        <span>${r[0]}${r[2] != null ? ` (${r[2]})` : ""}</span><strong>${fmtBytes(r[1])}</strong></div>`).join("");
}
function renderStorage() {
  const host = document.getElementById("saad-storage-breakdown");
  if (host) host.innerHTML = storageHtml();
}

function sectionHtml() {
  const p = prefs();
  const time = `${String(reminder.hour).padStart(2, "0")}:${String(reminder.minute).padStart(2, "0")}`;
  return `
  <section id="saad-downloads-settings" class="glass-card" style="margin:16px 0;padding:16px;border-radius:22px">
    <h3 style="margin:0 0 12px">${DL_MSG.section}</h3>
    <label style="display:flex;justify-content:space-between;align-items:center;min-height:48px">
      <span>${DL_MSG.wifiOnly}</span>
      <input type="checkbox" id="saad-dl-wifi" ${p.wifiOnly ? "checked" : ""} style="width:24px;height:24px;accent-color:#C4324B">
    </label>
    <label style="display:flex;justify-content:space-between;align-items:center;min-height:48px">
      <span>${DL_MSG.reminder}</span>
      <input type="checkbox" id="saad-reminder-enabled" ${reminder.enabled ? "checked" : ""} style="width:24px;height:24px;accent-color:#C4324B">
    </label>
    <label style="display:flex;justify-content:space-between;align-items:center;min-height:48px">
      <span>${DL_MSG.reminderTime}</span>
      <input type="time" id="saad-reminder-time" class="field-input" value="${time}" style="min-height:44px;width:auto">
    </label>
    <label style="display:flex;justify-content:space-between;align-items:center;min-height:48px">
      <span>${DL_MSG.skipIfRead}</span>
      <input type="checkbox" id="saad-reminder-skip" ${reminder.skipIfReadToday ? "checked" : ""} style="width:24px;height:24px;accent-color:#C4324B">
    </label>
    <h4 style="margin:16px 0 4px">${DL_MSG.bookReminders}</h4>
    <div id="saad-book-reminders-list">${bookRemindersHtml()}</div>
    <button type="button" id="saad-notif-settings" class="btn btn-soft btn-block" style="min-height:48px;margin-top:8px">${DL_MSG.channelSettings}</button>
    <div id="saad-dl-queue">${queueHtml()}</div>
  </section>
  <section id="saad-storage-settings" class="glass-card" style="margin:16px 0;padding:16px;border-radius:22px">
    <h3 style="margin:0 0 12px">${DL_MSG.storage}</h3>
    <div id="saad-storage-breakdown">${storageHtml()}</div>
    <div style="display:grid;gap:8px;margin-top:12px">
      <button type="button" class="btn btn-ghost btn-block" data-clear="cache" style="min-height:48px">${DL_MSG.clearCache}</button>
      <button type="button" class="btn btn-ghost btn-block" data-clear="podcast_downloads" style="min-height:48px">${DL_MSG.clearPodcast}</button>
      <button type="button" class="btn btn-danger-soft btn-block" data-clear="cloud_books_offline" style="min-height:48px">${DL_MSG.clearCloud}</button>
    </div>
  </section>`;
}

function bindSection(root) {
  root.querySelector("#saad-dl-wifi")?.addEventListener("change", (e) =>
    savePrefs({ wifiOnly: e.target.checked }));
  root.querySelector("#saad-reminder-enabled")?.addEventListener("change", (e) =>
    saveReminder({ enabled: e.target.checked }));
  root.querySelector("#saad-reminder-time")?.addEventListener("change", (e) => {
    const [h, m] = String(e.target.value || "21:30").split(":").map(Number);
    saveReminder({ hour: h || 0, minute: m || 0 });
  });
  root.querySelector("#saad-reminder-skip")?.addEventListener("change", (e) =>
    saveReminder({ skipIfReadToday: e.target.checked }));
  root.querySelector("#saad-notif-settings")?.addEventListener("click", () =>
    NativeAndroidBridge.openSystemNotificationSettings().catch(() => null));
  const onDelegatedClick = async (e) => {
    const pause = e.target.closest("[data-dl-pause]");
    const resume = e.target.closest("[data-dl-resume]");
    const cancel = e.target.closest("[data-dl-cancel]");
    const del = e.target.closest("[data-dl-delete]");
    const clear = e.target.closest("[data-clear]");
    const bookRemRemove = e.target.closest("[data-book-reminder-remove]");
    if (bookRemRemove) {
      await removeBookReminder(bookRemRemove.dataset.bookReminderRemove);
      bookRemRemove.closest("[data-book-reminder-row]")?.remove();
      const listHost = document.getElementById("saad-book-reminders-list");
      if (listHost && !listBookReminders().length) listHost.innerHTML = bookRemindersHtml();
      ctx?.showToast?.(DL_MSG.bookReminderDeleted, "success");
      return;
    }
    if (pause) await NativeAndroidBridge.downloadPause(pause.dataset.dlPause).catch(() => null);
    else if (resume) await NativeAndroidBridge.downloadResume(resume.dataset.dlResume).catch(() => null);
    else if (cancel) await NativeAndroidBridge.downloadCancel(cancel.dataset.dlCancel).catch(() => null);
    else if (del) await NativeAndroidBridge.downloadDeleteOffline(del.dataset.dlDelete).catch(() => null);
    else if (clear) {
      if (clear.dataset.armed !== "1") {
        clear.dataset.armed = "1";
        if (!clear.dataset.origLabel) clear.dataset.origLabel = clear.textContent;
        clear.textContent = DL_MSG.confirmClear;
        setTimeout(() => {
          if (clear.dataset.armed === "1") {
            clear.dataset.armed = "";
            if (clear.dataset.origLabel) clear.textContent = clear.dataset.origLabel;
          }
        }, 4000);
        return;
      }
      clear.dataset.armed = "";
      if (clear.dataset.origLabel) clear.textContent = clear.dataset.origLabel;
      storage = await NativeAndroidBridge.storageClearCategory(clear.dataset.clear).catch(() => null) || storage;
      NativeAndroidBridge.triggerHaptic("success").catch(() => null);
      ctx?.showToast?.(DL_MSG.cleaned, "success");
      publish(); renderStorage();
      return;
    } else return;
    refreshQueue();
  };
  root.querySelector("#saad-downloads-settings")?.addEventListener("click", onDelegatedClick);
  root.querySelector("#saad-storage-settings")?.addEventListener("click", onDelegatedClick);
}

function maybeInject() {
  if (!enabled()) return;
  const view = document.getElementById("app-view");
  if (!view || document.getElementById("saad-downloads-settings")) return;
  const route = String(location.hash || "");
  if (!route.includes("settings")) return;
  if (!view.children.length) return;
  const wrap = document.createElement("div");
  wrap.innerHTML = sectionHtml();
  while (wrap.firstChild) view.appendChild(wrap.firstChild);
  bindSection(view);
  refreshQueue();
  refreshStorage();
}

export const DownloadsRemindersStorage = {
  init(appCtx) {
    if (started || !enabled()) return;
    started = true;
    ctx = appCtx || null;
    reminder = { ...reminder, ...(prefs().reminder || {}) };
    publish();
    AppEventBus.on(APP_EVENTS.READING_PROGRESS_UPDATED, (payload) => {
      const title = payload?.title || payload?.bookTitle || "";
      const bookId = payload?.bookId || payload?.id || payload?.itemId || "";
      NativeAndroidBridge.reminderMarkReadToday(title, bookId).catch(() => null);
      if (title) reminder.lastBookTitle = title;
    });
    AppEventBus.on(APP_EVENTS.NATIVE_EVENT_RECEIVED, (d) => {
      if (!d || (d.type !== "downloadProgress" && d.type !== "downloadStatusChanged")) return;
      if (d.type === "downloadStatusChanged" && d.status === "completed")
        ctx?.showToast?.(DL_MSG.downloadDone, "success");
      if (d.type === "downloadStatusChanged" && d.status === "failed")
        ctx?.showToast?.(DL_MSG.downloadFailed, "danger");
      refreshQueue();
      if (d.status === "completed") refreshStorage();
    });
    syncBookRemindersNative().catch(() => null);
    refreshReminder().then(() => maybeInject());
    const view = document.getElementById("app-view");
    if (view && typeof MutationObserver !== "undefined") {
      new MutationObserver(() => maybeInject()).observe(view, { childList: true });
    }
    window.addEventListener("hashchange", () => setTimeout(maybeInject, 350));
    if (typeof window !== "undefined") {
      window.SaadDownloads = { startBackgroundDownload, refreshQueue, openBookReminderSheet, listBookReminders };
    }
  },
  startBackgroundDownload,
  refreshQueue,
  openBookReminderSheet,
  listBookReminders,
  getBookReminder,
  health() {
    return {
      engine: isNative() ? "workmanager" : "web_fallback",
      activeDownloads: queue.filter((q) => ["queued", "downloading"].includes(q.status)).length,
      completedDownloads: queue.filter((q) => q.status === "completed").length,
      reminder: { ...reminder },
      bookReminders: listBookReminders(),
      storage
    };
  }
};
