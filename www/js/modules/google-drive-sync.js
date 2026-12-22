/* Ext-03: Google Drive (drive.file only) + SAF book import + smart
   backup/restore. Existing local import, reader and stats stay as they
   are; this layer only adds. The access token lives in memory for the
   session only — never localStorage, never in the backup package.
   On web / Huawei (no GMS) everything degrades honestly: SAF import
   falls back to the file picker and local JSON backup keeps working. */
import { AppEventBus, APP_EVENTS } from "../core/event-bus.js";
import { NativeAndroidBridge } from "../core/native-bridge.js";
import { isFeatureEnabled } from "../core/feature-flags.js";
import { Store, LocalVault, emitStore } from "../core-sync.js";
import { validateBookMagic, sha256Hex } from "./file-gateways.js";
import {
  BACKUP_FILE_NAME, BACKUP_FOLDER_NAME, BACKUP_MAX_BYTES,
  buildBackupPackage, validateBackupPackage, normalizeBackupPackage,
  smartMergePackages, replaceFromPackage, canonicalBackupText, backupByteSize
} from "./drive-backup-core.js";

export const DRIVE_MSG = {
  section: "النسخ الاحتياطي وGoogle Drive",
  hint: "نسخة خفيفة من تقدمك وملاحظاتك وإحصائياتك فقط — بلا ملفات كتب وبلا روابط سحابية",
  connected: "متصل بـ Google Drive",
  notConnected: "غير متصل بـ Google Drive",
  noGms: "خدمات جوجل غير متاحة على هذا الجهاز — النسخ المحلي يعمل بالكامل",
  lastBackup: "آخر نسخة احتياطية",
  never: "لا نسخة بعد",
  connect: "ربط Google Drive",
  backupNow: "نسخ احتياطي الآن",
  restore: "استعادة من Google Drive",
  disconnect: "فصل الحساب",
  autoDaily: "نسخ احتياطي تلقائي يومي على الواي فاي",
  exportLocal: "تصدير نسخة محلية (JSON)",
  importLocal: "استيراد نسخة محلية",
  importDrive: "استيراد من Google Drive أو الجهاز",
  smartMerge: "الدمج الذكي (لا يضيع شيء)",
  replaceAll: "الاستبدال الكامل",
  confirmReplace: "متأكد؟ اضغط مجدداً للاستبدال",
  chooseRestore: "كيف تريد الاستعادة؟",
  backupDone: "تم النسخ الاحتياطي إلى Google Drive",
  backupSkipped: "لا تغيير منذ آخر نسخة احتياطية",
  restoreDone: "تمت الاستعادة بنجاح",
  disconnected: "تم فصل Google Drive — نسختك في حسابك باقية كما هي",
  needConsent: "يحتاج ربط Google Drive موافقتك أولاً",
  offline: "لا اتصال بالإنترنت حالياً",
  failed: "تعذر إتمام العملية، حاول مجدداً",
  invalidBackup: "ملف النسخة الاحتياطية غير صالح أو تالف",
  tooLarge: "النسخة الاحتياطية أكبر من الحد الآمن",
  exported: "تم تصدير النسخة المحلية",
  importing: "جاري استيراد الكتب",
  importedCount: "تم استيراد الكتب إلى مساحتي",
  duplicatesCount: "كتب موجودة مسبقاً في مساحتي",
  rejectedCount: "ملفات رُفضت لأنها ليست كتباً صالحة",
  online: "متصل بالإنترنت",
  offlineState: "غير متصل بالإنترنت"
};

const STATE_KEY = "saad_drive_backup_v1";
const RESTORED_LOCAL_KEY = "saad_restored_local_progress_v1";
const STATS_KEY = "saad_stats_engine_v1";
const NOTES_KEY = "saad_quick_notes_v1";
const AUTO_MIN_GAP_MS = 12 * 60 * 60 * 1000;
let ctx = null;
let started = false;
let accessToken = ""; // memory only, by design
let availability = null;

function enabled() { return isFeatureEnabled("FEATURE_GOOGLE_DRIVE_SYNC"); }
function state() {
  try { return JSON.parse(localStorage.getItem(STATE_KEY) || "{}") || {}; } catch (_) { return {}; }
}
function saveState(patch) {
  try { localStorage.setItem(STATE_KEY, JSON.stringify({ ...state(), ...patch })); } catch (_) {}
  publish();
}
function publish() {
  if (typeof window === "undefined") return;
  const s = state();
  window.__SAAD_DRIVE__ = {
    driveGmsAvailable: availability ? Boolean(availability.gmsAvailable) : null,
    driveConnected: Boolean(s.connected),
    driveScopeUsed: "drive.file",
    lastBackupAt: s.lastBackupAt || null,
    lastBackupSizeBytes: s.lastBackupSizeBytes || null
  };
}
function toast(msg, kind = "success") { ctx?.showToast?.(msg, kind); }
function readJson(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || "null") ?? fallback; } catch (_) { return fallback; }
}

/* ---------- gather / apply ---------- */
async function gatherSections() {
  const localBooks = await LocalVault.listLocalBooks().catch(() => []);
  const byId = new Map(localBooks.map((b) => [b.id, b]));
  const readingProgress = {};
  for (const [id, p] of Object.entries(Store.readingProgress || {})) {
    const local = byId.get(id);
    readingProgress[id] = local
      ? { ...p, sha256: local.sha256 || p.sha256 || "", title: p.title || local.title || "",
          format: local.format || p.format || "", origin: "local_device" }
      : { ...p };
  }
  // Local books with no progress entry yet still travel by fingerprint,
  // so a re-import on a new phone can relink notes and progress.
  for (const b of localBooks) {
    if (b.sha256 && !readingProgress[b.id]) {
      readingProgress[b.id] = { sha256: b.sha256, title: b.title || "", format: b.format || "",
        origin: "local_device", page: b.lastPage || 0, updatedAtMs: b.updatedAtMs || 0 };
    }
  }
  const statsRaw = readJson(STATS_KEY, null) || {};
  return {
    readingProgress,
    bookmarksAndQuotes: Store.bookmarksAndHighlights || [],
    quickNotes: readJson(NOTES_KEY, []),
    podcastSubscriptions: Store.podcastSubscriptions || [],
    podcastProgress: Store.podcastProgress || {},
    stats: { ...statsRaw, legacy: { ...(statsRaw.legacy || {}), ...(Store.stats || {}) } },
    preferences: {
      ...(Store.prefs || {}),
      language: (() => { try { return localStorage.getItem("saad-lang") || ""; } catch (_) { return ""; } })(),
      theme: (() => { try { return localStorage.getItem("saad_theme_v1") || ""; } catch (_) { return ""; } })()
    }
  };
}

async function sha256Text(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function buildCurrentBackup() {
  const pkg = buildBackupPackage(await gatherSections(), {
    deviceName: (typeof navigator !== "undefined" && navigator.userAgentData?.platform) || ""
  });
  pkg.checksumSha256 = await sha256Text(canonicalBackupText(pkg));
  return pkg;
}

async function verifyChecksum(pkg) {
  if (!pkg?.checksumSha256) return true;
  return (await sha256Text(canonicalBackupText(pkg))) === pkg.checksumSha256;
}

function applySections(sections) {
  Store.readingProgress = sections.readingProgress || {};
  Store.bookmarksAndHighlights = sections.bookmarksAndQuotes || [];
  Store.podcastSubscriptions = sections.podcasts?.subscriptions || [];
  Store.podcastProgress = sections.podcasts?.progress || {};
  if (sections.preferences && Object.keys(sections.preferences).length) {
    const { language, theme, ...prefs } = sections.preferences;
    Store.prefs = { ...Store.prefs, ...prefs };
    try {
      if (language) localStorage.setItem("saad-lang", language);
      if (theme) localStorage.setItem("saad_theme_v1", theme);
      localStorage.setItem("saad_local_prefs_v3", JSON.stringify(Store.prefs));
    } catch (_) {}
  }
  try { localStorage.setItem(NOTES_KEY, JSON.stringify(sections.quickNotes || [])); } catch (_) {}
  const prevStats = readJson(STATS_KEY, {}) || {};
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify({ ...prevStats, ...sections.stats }));
  } catch (_) {}
  if (sections.stats?.legacy && Store.stats) {
    Store.stats.readingMinutes = Math.max(Number(Store.stats.readingMinutes || 0), Number(sections.stats.legacy.readingMinutes || 0));
    Store.stats.listeningMinutes = Math.max(Number(Store.stats.listeningMinutes || 0), Number(sections.stats.legacy.listeningMinutes || 0));
    Store.stats.booksCompleted = Math.max(Number(Store.stats.booksCompleted || 0), Number(sections.stats.legacy.booksCompleted || 0));
  }
  // Local-book progress whose file is not on this device yet: keep it by
  // fingerprint so the next import relinks it automatically.
  const pending = {};
  for (const p of Object.values(sections.readingProgress || {})) {
    if (p?.sha256) pending[p.sha256] = p;
  }
  try { localStorage.setItem(RESTORED_LOCAL_KEY, JSON.stringify(pending)); } catch (_) {}
  emitStore("drive_restore");
  AppEventBus.emit(APP_EVENTS.STATS_UPDATED, { restored: true });
  AppEventBus.emit(APP_EVENTS.CATALOG_UPDATED, { restored: true });
}

export async function restoreFromPackage(raw, mode = "smart_merge") {
  const check = validateBackupPackage(raw);
  if (!check.ok) { toast(check.code === "too_large" ? DRIVE_MSG.tooLarge : DRIVE_MSG.invalidBackup, "warning"); return { ok: false, code: check.code }; }
  if (!(await verifyChecksum(raw))) { toast(DRIVE_MSG.invalidBackup, "warning"); return { ok: false, code: "checksum" }; }
  const remote = normalizeBackupPackage(raw);
  const local = await buildCurrentBackup();
  const sections = mode === "replace" ? replaceFromPackage(remote) : smartMergePackages(local, remote);
  applySections(sections);
  toast(DRIVE_MSG.restoreDone);
  return { ok: true, mode };
}

/* ---------- Drive REST (drive.file only) ---------- */
async function ensureToken(interactive) {
  if (accessToken) return accessToken;
  const res = await NativeAndroidBridge.driveRequestAuthorization(interactive).catch(() => null);
  if (res?.accessToken) { accessToken = String(res.accessToken); return accessToken; }
  if (res?.needsInteractiveConsent) throw Object.assign(new Error("consent"), { code: "needs_consent" });
  throw Object.assign(new Error("auth"), { code: res?.code || "auth_failed" });
}

async function driveFetch(url, options = {}, interactive = false) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw Object.assign(new Error("offline"), { code: "offline" });
  }
  const attempt = async (token) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      return await fetch(url, {
        ...options, signal: ctrl.signal,
        headers: { ...(options.headers || {}), Authorization: `Bearer ${token}` }
      });
    } finally { clearTimeout(timer); }
  };
  let res = await attempt(await ensureToken(interactive));
  if (res.status === 401) { // one silent re-auth, then give up honestly
    accessToken = "";
    res = await attempt(await ensureToken(interactive));
  }
  if (!res.ok) throw Object.assign(new Error(`drive_${res.status}`), { code: `drive_${res.status}` });
  return res;
}

async function findBackupFile(interactive) {
  const q = encodeURIComponent("appProperties has { key='saadBackup' and value='v1' } and trashed=false");
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime,size)&pageSize=5`,
    {}, interactive);
  const data = await res.json().catch(() => ({}));
  return (data.files || [])[0] || null;
}

async function ensureBackupFolder(interactive) {
  const s = state();
  if (s.folderId) return s.folderId;
  try {
    const q = encodeURIComponent(
      `name='${BACKUP_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
    const res = await driveFetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=5`, {}, interactive);
    const found = ((await res.json().catch(() => ({}))).files || [])[0];
    if (found?.id) { saveState({ folderId: found.id }); return found.id; }
    const created = await driveFetch("https://www.googleapis.com/drive/v3/files", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: BACKUP_FOLDER_NAME, mimeType: "application/vnd.google-apps.folder",
        appProperties: { saadBackupFolder: "v1" } })
    }, interactive);
    const folder = await created.json().catch(() => ({}));
    if (folder.id) { saveState({ folderId: folder.id }); return folder.id; }
  } catch (_) { /* root of drive.file still works */ }
  return "";
}

function multipartBody(metadata, text) {
  const boundary = "saad_backup_boundary_7f3a";
  return {
    contentType: `multipart/related; boundary=${boundary}`,
    body: `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}`
      + `\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${text}\r\n--${boundary}--`
  };
}

export async function backupNow({ silent = false, interactive = !silent } = {}) {
  const pkg = await buildCurrentBackup();
  const size = backupByteSize(pkg);
  if (size > BACKUP_MAX_BYTES) { if (!silent) toast(DRIVE_MSG.tooLarge, "warning"); return { ok: false, code: "too_large" }; }
  const s = state();
  const { exportedAt, deviceName, checksumSha256, ...content } = pkg;
  const contentHash = await sha256Text(canonicalBackupText(content));
  if (silent && s.lastBackupHash && s.lastBackupHash === contentHash) {
    return { ok: true, skipped: true };
  }
  try {
    const existing = await findBackupFile(interactive);
    const text = JSON.stringify(pkg);
    let fileId = existing?.id || s.fileId || "";
    if (fileId) {
      const mp = multipartBody({ name: BACKUP_FILE_NAME, appProperties: { saadBackup: "v1" } }, text);
      await driveFetch(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=multipart`,
        { method: "PATCH", headers: { "Content-Type": mp.contentType }, body: mp.body }, interactive);
    } else {
      const folderId = await ensureBackupFolder(interactive);
      const metadata = { name: BACKUP_FILE_NAME, mimeType: "application/json",
        appProperties: { saadBackup: "v1" }, ...(folderId ? { parents: [folderId] } : {}) };
      const mp = multipartBody(metadata, text);
      const res = await driveFetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,size,modifiedTime",
        { method: "POST", headers: { "Content-Type": mp.contentType }, body: mp.body }, interactive);
      fileId = (await res.json().catch(() => ({}))).id || "";
    }
    saveState({ connected: true, fileId, lastBackupAt: new Date().toISOString(),
      lastBackupSizeBytes: size, lastBackupHash: contentHash });
    if (!silent) toast(DRIVE_MSG.backupDone);
    return { ok: true, fileId, sizeBytes: size };
  } catch (e) {
    if (!silent) toast(e?.code === "offline" ? DRIVE_MSG.offline
      : e?.code === "needs_consent" ? DRIVE_MSG.needConsent : DRIVE_MSG.failed, "warning");
    return { ok: false, code: e?.code || "failed" };
  }
}

export async function getRemoteBackupMeta() {
  const file = await findBackupFile(false).catch(() => null);
  if (!file) return null;
  return { fileId: file.id, modifiedTime: file.modifiedTime || "", sizeBytes: Number(file.size || 0) };
}

export async function restoreFromDrive(mode = "smart_merge") {
  try {
    const file = await findBackupFile(true);
    if (!file?.id) { toast(DRIVE_MSG.invalidBackup, "warning"); return { ok: false, code: "not_found" }; }
    const res = await driveFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`, {}, true);
    const raw = await res.json().catch(() => null);
    return restoreFromPackage(raw, mode);
  } catch (e) {
    toast(e?.code === "offline" ? DRIVE_MSG.offline
      : e?.code === "needs_consent" ? DRIVE_MSG.needConsent : DRIVE_MSG.failed, "warning");
    return { ok: false, code: e?.code || "failed" };
  }
}

export async function connectDrive() {
  try {
    await ensureToken(true);
    saveState({ connected: true });
    return backupNow({ interactive: false });
  } catch (e) {
    toast(e?.code === "needs_consent" ? DRIVE_MSG.needConsent : DRIVE_MSG.failed, "warning");
    return { ok: false, code: e?.code || "failed" };
  }
}

export async function disconnectDrive() {
  accessToken = "";
  await NativeAndroidBridge.driveDisconnect().catch(() => null);
  saveState({ connected: false, fileId: "", folderId: "" });
  toast(DRIVE_MSG.disconnected);
  return { ok: true };
}

/* ---------- local JSON fallback (web + Huawei + airplane) ---------- */
export async function exportLocalBackupFile() {
  const pkg = await buildCurrentBackup();
  const text = JSON.stringify(pkg, null, 2);
  const fileName = `saad-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const native = await NativeAndroidBridge.shareTextFile(fileName, text, "application/json").catch(() => null);
  if (native?.shared) { toast(DRIVE_MSG.exported); return { ok: true, method: "native" }; }
  try {
    const file = new File([text], fileName, { type: "application/json" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: fileName });
    } else {
      const url = URL.createObjectURL(file);
      const a = document.createElement("a");
      a.href = url; a.download = fileName; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
    toast(DRIVE_MSG.exported);
    return { ok: true, method: "web" };
  } catch (_) {
    toast(DRIVE_MSG.failed, "warning");
    return { ok: false };
  }
}

export async function importLocalBackupFile(file, mode = "smart_merge") {
  try {
    if (!file || file.size > BACKUP_MAX_BYTES) { toast(DRIVE_MSG.tooLarge, "warning"); return { ok: false }; }
    const raw = JSON.parse(await file.text());
    return restoreFromPackage(raw, mode);
  } catch (_) {
    toast(DRIVE_MSG.invalidBackup, "warning");
    return { ok: false, code: "invalid_backup" };
  }
}

/* ---------- SAF import (Drive or device) ---------- */
async function importNativePayload(payload) {
  const name = String(payload.name || payload.fileName || "book.pdf");
  const format = payload.format || "";
  const existing = (await LocalVault.listLocalBooks().catch(() => []))
    .find((b) => payload.sha256 && b.sha256 === payload.sha256);
  if (existing) return { status: "duplicate", record: existing };
  const url = globalThis.Capacitor?.convertFileSrc
    ? globalThis.Capacitor.convertFileSrc(payload.localPath) : payload.localPath;
  const res = await fetch(url);
  if (!res.ok) return { status: "rejected" };
  const blob = await res.blob();
  const file = new File([blob], name, { type: payload.mimeType || blob.type });
  if (!(await validateBookMagic(file, format))) return { status: "rejected" };
  const sha256 = payload.sha256 || (await sha256Hex(file));
  const record = await LocalVault.saveLocalBook({
    title: payload.title || name.replace(/\.(pdf|epub)$/i, "").replace(/[_-]+/g, " ").trim(),
    authorName: "ملف مستورد من الجهاز", category: "ملفات محلية", series: "", notes: "", tags: [],
    format, fileName: name, mimeType: payload.mimeType || file.type,
    sizeBytes: file.size || 0, fileBlob: file, coverDataUrl: "",
    origin: "local_device", importSource: payload.importSource || "device",
    sha256, nativeLocalFileName: payload.localFileName || ""
  });
  // Relink restored progress/notes by fingerprint.
  const pending = readJson(RESTORED_LOCAL_KEY, {}) || {};
  const restored = sha256 ? pending[sha256] : null;
  if (restored) {
    Store.readingProgress = { ...Store.readingProgress, [record.id]: { ...restored, bookId: record.id } };
    emitStore("drive_relink");
  }
  return { status: "imported", record };
}

export async function pickAndImportBooks() {
  const res = await NativeAndroidBridge.pickBooksFromDriveOrDevice(true).catch(() => null);
  if (!res) return null; // web / no native picker: caller falls back
  const imported = [], duplicates = [], rejected = [...(res.rejected || [])];
  for (const payload of [...(res.imported || []), ...(res.duplicates || [])]) {
    try {
      const out = await importNativePayload(payload);
      if (out.status === "imported") imported.push(out.record);
      else if (out.status === "duplicate") duplicates.push(out.record);
      else rejected.push(payload);
    } catch (_) { rejected.push(payload); }
  }
  if (imported.length) {
    NativeAndroidBridge.triggerHaptic("success").catch(() => null);
    toast(`${DRIVE_MSG.importedCount} (${imported.length})`);
  }
  if (duplicates.length) toast(`${DRIVE_MSG.duplicatesCount} (${duplicates.length})`, "default");
  if (rejected.length) toast(`${DRIVE_MSG.rejectedCount} (${rejected.length})`, "warning");
  return { imported, duplicates, rejected, cancelled: Boolean(res.cancelled) };
}

/* ---------- settings section ---------- */
function fmtDate(iso) {
  if (!iso) return DRIVE_MSG.never;
  try { return new Intl.DateTimeFormat(document.documentElement.lang || "ar",
    { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)); } catch (_) { return iso; }
}
function sectionHtml() {
  const s = state();
  const connected = Boolean(s.connected);
  const gms = availability ? availability.gmsAvailable : null;
  const status = gms === false ? DRIVE_MSG.noGms
    : connected ? DRIVE_MSG.connected : DRIVE_MSG.notConnected;
  const online = typeof navigator === "undefined" || navigator.onLine !== false;
  return `
  <section id="saad-drive-settings" class="glass-card" style="margin:16px 0;padding:16px;border-radius:22px">
    <h3 style="margin:0 0 4px">${DRIVE_MSG.section}</h3>
    <p style="margin:0 0 12px;opacity:.75">${DRIVE_MSG.hint}</p>
    <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
      <span>${status}</span>
      <span>${online ? DRIVE_MSG.online : DRIVE_MSG.offlineState}</span>
    </div>
    <div style="display:flex;justify-content:space-between;gap:8px;margin-top:6px">
      <span>${DRIVE_MSG.lastBackup}</span><strong>${fmtDate(s.lastBackupAt)}</strong>
    </div>
    <div style="display:grid;gap:8px;margin-top:12px">
      ${connected
        ? `<button type="button" id="saad-drive-backup" class="btn btn-primary btn-block" style="min-height:48px">${DRIVE_MSG.backupNow}</button>
           <button type="button" id="saad-drive-restore" class="btn btn-soft btn-block" style="min-height:48px">${DRIVE_MSG.restore}</button>`
        : `<button type="button" id="saad-drive-connect" class="btn btn-primary btn-block" style="min-height:48px" ${gms === false ? "disabled" : ""}>${DRIVE_MSG.connect}</button>`}
      <div id="saad-drive-restore-choices" hidden>
        <p style="margin:4px 0 8px">${DRIVE_MSG.chooseRestore}</p>
        <div style="display:grid;gap:8px">
          <button type="button" id="saad-drive-restore-smart" class="btn btn-primary btn-block" style="min-height:48px">${DRIVE_MSG.smartMerge}</button>
          <button type="button" id="saad-drive-restore-replace" class="btn btn-danger-soft btn-block" style="min-height:48px">${DRIVE_MSG.replaceAll}</button>
        </div>
      </div>
      <label style="display:flex;justify-content:space-between;align-items:center;min-height:48px">
        <span>${DRIVE_MSG.autoDaily}</span>
        <input type="checkbox" id="saad-drive-auto" ${s.autoDaily !== false ? "checked" : ""} style="width:24px;height:24px;accent-color:#C4324B">
      </label>
      <button type="button" id="saad-drive-export" class="btn btn-ghost btn-block" style="min-height:48px">${DRIVE_MSG.exportLocal}</button>
      <button type="button" id="saad-drive-import" class="btn btn-ghost btn-block" style="min-height:48px">${DRIVE_MSG.importLocal}</button>
      <input type="file" id="saad-drive-import-file" accept=".json,application/json" class="hidden" />
      ${connected ? `<button type="button" id="saad-drive-disconnect" class="btn btn-ghost btn-block" style="min-height:48px">${DRIVE_MSG.disconnect}</button>` : ""}
    </div>
  </section>`;
}
function rerenderSection() {
  const old = document.getElementById("saad-drive-settings");
  if (!old) return;
  const wrap = document.createElement("div");
  wrap.innerHTML = sectionHtml();
  const fresh = wrap.firstElementChild;
  old.replaceWith(fresh);
  bindSection(fresh);
}
function bindSection(root) {
  const busy = async (btn, fn) => {
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    try { await fn(); } finally { btn.disabled = false; rerenderSection(); }
  };
  root.querySelector("#saad-drive-connect")?.addEventListener("click", (e) => busy(e.currentTarget, connectDrive));
  root.querySelector("#saad-drive-backup")?.addEventListener("click", (e) => busy(e.currentTarget, () => backupNow()));
  root.querySelector("#saad-drive-disconnect")?.addEventListener("click", (e) => busy(e.currentTarget, disconnectDrive));
  root.querySelector("#saad-drive-export")?.addEventListener("click", (e) => busy(e.currentTarget, exportLocalBackupFile));
  root.querySelector("#saad-drive-restore")?.addEventListener("click", () => {
    const box = root.querySelector("#saad-drive-restore-choices");
    if (box) box.hidden = !box.hidden;
  });
  root.querySelector("#saad-drive-restore-smart")?.addEventListener("click", (e) =>
    busy(e.currentTarget, () => restoreFromDrive("smart_merge")));
  root.querySelector("#saad-drive-restore-replace")?.addEventListener("click", (e) => {
    const btn = e.currentTarget;
    if (btn.dataset.armed !== "1") {
      btn.dataset.armed = "1";
      btn.textContent = DRIVE_MSG.confirmReplace;
      setTimeout(() => { btn.dataset.armed = ""; btn.textContent = DRIVE_MSG.replaceAll; }, 4000);
      return;
    }
    busy(btn, () => restoreFromDrive("replace"));
  });
  root.querySelector("#saad-drive-auto")?.addEventListener("change", (e) =>
    saveState({ autoDaily: e.target.checked }));
  const fileInput = root.querySelector("#saad-drive-import-file");
  root.querySelector("#saad-drive-import")?.addEventListener("click", () => fileInput?.click());
  fileInput?.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (file) { await importLocalBackupFile(file, "smart_merge"); rerenderSection(); }
  });
}
function maybeInject() {
  if (!enabled()) return;
  const view = document.getElementById("app-view");
  if (!view || document.getElementById("saad-drive-settings")) return;
  if (!String(location.hash || "").includes("settings")) return;
  if (!view.children.length) return;
  const wrap = document.createElement("div");
  wrap.innerHTML = sectionHtml();
  while (wrap.firstChild) view.appendChild(wrap.firstChild);
  bindSection(view);
}

async function maybeAutoBackup() {
  const s = state();
  if (!s.connected || s.autoDaily === false) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const type = navigator.connection?.type;
  if (type && !["wifi", "ethernet"].includes(type)) return;
  const last = Date.parse(s.lastBackupAt || "") || 0;
  if (Date.now() - last < AUTO_MIN_GAP_MS) return;
  await backupNow({ silent: true, interactive: false }).catch(() => null);
}

export const GoogleDriveSync = {
  init(appCtx) {
    if (started || !enabled()) return;
    started = true;
    ctx = appCtx || null;
    publish();
    NativeAndroidBridge.driveGetAvailability().then((a) => {
      availability = a || null;
      if (a?.lastBackupAt && !state().lastBackupAt) {
        saveState({ lastBackupAt: a.lastBackupAt, lastBackupSizeBytes: a.lastBackupSizeBytes || null });
      }
      publish();
      rerenderSection();
    }).catch(() => null);
    maybeInject();
    const view = document.getElementById("app-view");
    if (view && typeof MutationObserver !== "undefined") {
      new MutationObserver(() => maybeInject()).observe(view, { childList: true });
    }
    window.addEventListener("hashchange", () => setTimeout(maybeInject, 350));
    setTimeout(() => maybeAutoBackup(), 6000);
    if (typeof window !== "undefined") {
      window.SaadDrive = { backupNow, restoreFromDrive, connectDrive, disconnectDrive,
        exportLocalBackupFile, importLocalBackupFile, pickAndImportBooks, getRemoteBackupMeta };
    }
  },
  backupNow, restoreFromDrive, connectDrive, disconnectDrive,
  exportLocalBackupFile, importLocalBackupFile, pickAndImportBooks, getRemoteBackupMeta
};
