/* Task 5: native file gateways + unified sharing.
   Existing local import (library picker) and ShareBridge stay as they are;
   this module only adds: Open With / Share Target intake (local_device,
   never cloud-shielded), SHA-256 dedupe, and one shareContent() that can
   never attach a cloud book file or a raw bridge/R2 link. */
import { AppEventBus, APP_EVENTS } from "../core/event-bus.js";
import { normalizeContentItem } from "../core/content-model.js";
import { NativeAndroidBridge } from "../core/native-bridge.js";
import { isFeatureEnabled } from "../core/feature-flags.js";
import { LocalVault } from "../core-sync.js";
import { ShareBridge, haptic } from "../native-bridge.js";
import { saadShareUrl } from "../deep-link-url.js";

export const MSG = {
  importing: "جاري استيراد الكتاب إلى مكتبتك",
  imported: "تم استيراد الكتاب إلى مكتبتك",
  already: "الكتاب موجود مسبقاً في مكتبتك",
  resume: "متابعة القراءة من حيث توقفت",
  unsupported: "صيغة الملف غير مدعومة",
  tooLarge: "الملف كبير جداً للاستيراد",
  corrupt: "الملف تالف أو ليس كتاباً صالحاً",
  shareLocalFile: "مشاركة ملف الكتاب"
};
const MAX_BYTES = 250 * 1024 * 1024;
let ctxRef = null, started = false, busy = false;

export async function sha256Hex(blob) {
  try {
    const buf = await blob.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", buf);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch (_) { return ""; }
}
export async function validateBookMagic(file, format) {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const ascii = String.fromCharCode(...head);
  if (format === "pdf") return ascii.startsWith("%PDF-");
  if (format === "epub") return head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
  if (format === "txt") return !head.includes(0);
  return false;
}
function formatOf(name = "", mime = "") {
  const n = String(name).toLowerCase(), m = String(mime).toLowerCase();
  if (n.endsWith(".epub") || m.includes("epub")) return "epub";
  if (n.endsWith(".txt") || m.startsWith("text/")) return "txt";
  if (n.endsWith(".pdf") || m.includes("pdf")) return "pdf";
  return "";
}
function cleanTitle(name) {
  return String(name || "").replace(/\.(pdf|epub|txt)$/i, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim() || "كتاب محلي";
}
async function findByHash(sha) {
  if (!sha) return null;
  const books = await LocalVault.listLocalBooks().catch(() => []);
  return books.find((b) => b.sha256 === sha) || null;
}
async function openRecord(record, already) {
  haptic("success");
  ctxRef?.showToast?.(already ? MSG.resume : MSG.imported, "success");
  ctxRef?.navigate?.(`local-book/${encodeURIComponent(record.id)}`);
  await ctxRef?.openReader?.({
    isLocal: true, localBook: record, localBookId: record.id,
    bookId: record.id, title: record.title, authorName: record.authorName,
    format: record.format,
    startPage: already && record.lastPage > 1 ? record.lastPage : undefined
  });
}
/* Intake from native payload (metadata + private localPath) or legacy File. */
export async function handleIncomingPayload(payload) {
  if (!payload || busy) return null;
  if (payload.errorCode) {
    const msg = payload.errorCode === "too_large" ? MSG.tooLarge
      : payload.errorCode === "unsupported" ? MSG.unsupported : MSG.corrupt;
    ctxRef?.showToast?.(msg, "warning");
    return null;
  }
  if (!payload.hasFile && !payload.localPath && !payload.file) return null;
  busy = true;
  try {
    const name = String(payload.name || payload.fileName || payload.file?.name || "book.pdf");
    const mime = String(payload.mimeType || payload.file?.type || "");
    const format = payload.format || formatOf(name, mime);
    if (!format) { ctxRef?.showToast?.(MSG.unsupported, "warning"); return null; }
    if (Number(payload.size || payload.sizeBytes || payload.file?.size || 0) > MAX_BYTES) {
      ctxRef?.showToast?.(MSG.tooLarge, "warning"); return null;
    }
    const existing = await findByHash(payload.sha256 || "");
    if (existing) { await openRecord(existing, true); return existing; }

    ctxRef?.showToast?.(MSG.importing, "default", 2400);
    let file = payload.file || null;
    if (!file && payload.localPath) {
      const url = globalThis.Capacitor?.convertFileSrc
        ? globalThis.Capacitor.convertFileSrc(payload.localPath) : payload.localPath;
      const res = await fetch(url);
      if (!res.ok) throw new Error(MSG.corrupt);
      const blob = await res.blob();
      file = new File([blob], name, { type: mime || blob.type });
    }
    if (!file) return null;
    if (!(await validateBookMagic(file, format))) {
      ctxRef?.showToast?.(MSG.corrupt, "warning"); return null;
    }
    const sha256 = payload.sha256 || (await sha256Hex(file));
    const dup = await findByHash(sha256);
    if (dup) { await openRecord(dup, true); return dup; }
    const record = await LocalVault.saveLocalBook({
      title: payload.title || cleanTitle(name),
      authorName: "ملف مستورد من الجهاز",
      category: "ملفات محلية", series: "", notes: "", tags: [],
      format, fileName: name, mimeType: mime || file.type,
      sizeBytes: file.size || 0, fileBlob: file, coverDataUrl: "",
      origin: "local_device", sha256,
      nativeLocalFileName: payload.localFileName || ""
    });
    normalizeContentItem({ ...record, type: "book" }, "local_device");
    await openRecord(record, Boolean(payload.alreadyImported));
    return record;
  } catch (_) {
    ctxRef?.showToast?.(MSG.corrupt, "danger");
    return null;
  } finally { busy = false; }
}

/* One share door. Cloud: public page link only — file/raw links stripped. */
export async function shareContent(item = {}, options = {}) {
  const origin = item.origin || (item.isLocal ? "local_device" : "safaqat_cloud");
  const title = String(options.title || item.title || item.name || "SAAD");
  if (origin === "safaqat_cloud" && item.type !== "podcast_episode" && item.type !== "podcast_show") {
    const url = saadShareUrl(`book/${encodeURIComponent(item.id || "")}`);
    const text = options.text || `اقرأ «${title}»${item.authorName ? ` للكاتب ${item.authorName}` : ""} عبر دار صفقات كتابية وتطبيق SAAD:`;
    const native = await NativeAndroidBridge.shareNative({ title, text, url }).catch(() => null);
    return native?.shared ? { ok: true, method: "native" } : ShareBridge.shareLink({ title, text, url });
  }
  if (item.type === "podcast_episode" || item.type === "podcast_show") {
    const kind = item.type === "podcast_episode" ? "episode" : "podcast";
    const qs = kind === "episode" && item.podcastId ? `?podcast=${encodeURIComponent(item.podcastId)}` : "";
    const url = saadShareUrl(`${kind}/${encodeURIComponent(item.id || "")}${qs}`);
    const text = options.text || title;
    const native = await NativeAndroidBridge.shareNative({ title, text, url }).catch(() => null);
    return native?.shared ? { ok: true, method: "native" } : ShareBridge.shareLink({ title, text, url });
  }
  if (options.quoteText) {
    const text = `«${options.quoteText}»${title ? `\n— ${title}` : ""}`;
    const native = await NativeAndroidBridge.shareNative({ title, text }).catch(() => null);
    return native?.shared ? { ok: true, method: "native" } : ShareBridge.shareLink({ title, text });
  }
  if (item.nativeLocalFileName) {
    const native = await NativeAndroidBridge.shareNative({
      title, text: options.text || "", localFileName: item.nativeLocalFileName,
      displayFileName: options.fileName || options.file?.name || "",
      mimeType: item.mimeType || options.file?.type || ""
    }).catch(() => null);
    if (native?.shared) return { ok: true, method: "native" };
  }
  if (options.file) return ShareBridge.shareFile({ file: options.file, title, text: options.text || "" });
  const rawUrl = String(options.url || "").trim();
  const safeUrl = /^https:\/\//i.test(rawUrl)
    && !/\.(r2\.dev|cloudflarestorage\.com)|firebasestorage\.googleapis\.com/i.test(rawUrl)
    ? rawUrl : "";
  return ShareBridge.shareLink({ title, text: options.text || "", url: safeUrl });
}

export const FileGateways = {
  init(ctx) {
    ctxRef = ctx || ctxRef;
    if (started || !isFeatureEnabled("task05")) return;
    started = true;
    const intake = (detail) => {
      if (typeof window !== "undefined" && window.SaadBiometricPrivacy?.isLocked?.()) {
        window.SaadBiometricPrivacy.gateAfterUnlock(() => handleIncomingPayload(detail));
        return;
      }
      handleIncomingPayload(detail);
    };
    if (typeof window !== "undefined") {
      window.addEventListener("saad:incoming-file", (e) => intake(e.detail));
      window.__SAAD_FILE_GATEWAYS__ = { ready: true };
    }
    AppEventBus.on(APP_EVENTS.NATIVE_EVENT_RECEIVED, (d) => {
      if (d?.type === "incomingFileReady") intake(d);
    });
    AppEventBus.on(APP_EVENTS.APP_READY, async () => {
      const pending = await NativeAndroidBridge.consumePendingIncomingFile().catch(() => null);
      if (pending?.hasFile || pending?.errorCode) intake(pending);
      const status = await NativeAndroidBridge.getFileGatewaysStatus().catch(() => null);
      if (typeof window !== "undefined" && status) {
        const books = await LocalVault.listLocalBooks().catch(() => []);
        window.__SAAD_FILE_GATEWAYS__ = {
          fileGatewaysReady: Boolean(status.fileGatewaysReady),
          fileProviderConfigured: Boolean(status.fileProviderConfigured),
          localBooksCount: books.length
        };
      }
    });
  },
  handleIncomingPayload, shareContent
};
