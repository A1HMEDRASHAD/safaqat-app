/* ============================================================================
 * منصة «ص» — محرك «مكتبتي المعزولة» واستوديو الملفات المحلية (#library / #local-book/:id)
 * استيراد PDF/EPUB/TXT بتوليد الغلاف التلقائي + الرفوف + المحفوظات أوفلاين + الإشارات
 * ========================================================================== */

import {
  Store,
  LocalVault,
  formatBytes,
  getVisibleBooks,
  getBookCoverUrl,
  canReadBookFull,
  isKidsModeActive,
  toggleFavoriteBook,
  toggleReadLaterBook,
  saveShelf,
  deleteShelf,
  toggleBookInShelf,
  deleteBookmarkOrHighlight,
  isBookFinished,
  markBookFinished,
  getRecentPodcastHistory
} from "./core-sync.js";
import { haptic, ShareBridge } from "./native-bridge.js";
import { shareContent, sha256Hex, validateBookMagic, MSG as GATEWAY_MSG } from "./modules/file-gateways.js";
import { NativeAndroidBridge } from "./core/native-bridge.js";
import { openBookReminderSheet, getBookReminder } from "./modules/downloads-reminders-storage.js";
import { pickAndImportBooks } from "./modules/google-drive-sync.js";

const PDFJS_VERSION = "4.4.168";
const PDFJS_BASE = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}`;
const JSZIP_ESM_URL = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm";

let pdfjsLibCache = null;
let jsZipCache = null;

async function loadPdfJs() {
  if (pdfjsLibCache) return pdfjsLibCache;
  const mod = await import(`${PDFJS_BASE}/build/pdf.min.mjs`);
  mod.GlobalWorkerOptions.workerSrc = `${PDFJS_BASE}/build/pdf.worker.min.mjs`;
  pdfjsLibCache = mod;
  return mod;
}

async function loadJsZip() {
  if (jsZipCache) return jsZipCache;
  const mod = await import(JSZIP_ESM_URL);
  jsZipCache = mod.default || mod;
  return jsZipCache;
}

/* ============================================================================
 * 1. الحالة المحلية لتبويبات مكتبتي وفلاترها
 * ========================================================================== */

const libState = {
  mode: "cloud", // cloud (#library: كل كتب السحابة) | space (#my-space: الشخصية)
  subFilter: "all", // all | reading | unread | finished
  activeTab: "reading", // reading | saved | local | offline | shelves | marks
  savedSubTab: "favorites", // favorites | read_later
  marksFilter: "all", // all | highlight | bookmark | audio_moment
  importing: false
};

/* ============================================================================
 * 2. أدوات مساعدة لتوليد الأغلفة تلقائياً وتنسيق الملفات المحلية
 * ========================================================================== */

function formatAudioStamp(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds || 0)));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatArabicDate(ms) {
  if (!ms) return "";
  try {
    return new Intl.DateTimeFormat((window.SaadI18n&&window.SaadI18n.locale?window.SaadI18n.locale():"ar-EG"), { day: "numeric", month: "short", year: "numeric" }).format(new Date(ms));
  } catch (_) {
    return "";
  }
}

function detectFormatFromFile(file) {
  const name = String(file?.name || "").toLowerCase();
  const type = String(file?.type || "").toLowerCase();
  if (name.endsWith(".epub") || type.includes("epub")) return "epub";
  if (name.endsWith(".txt") || type.startsWith("text/")) return "txt";
  if (name.endsWith(".pdf") || type.includes("pdf")) return "pdf";
  return "";
}

function cleanFileTitle(fileName) {
  return String(fileName || "كتاب محلي")
    .replace(/\.(pdf|epub|txt)$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sanitizeDownloadName(str) {
  return String(str || "book")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, "_")
    .trim()
    .slice(0, 80);
}

function resolveZipPath(baseFilePath, relativePath) {
  const cleanRel = String(relativePath || "").split("#")[0].split("?")[0];
  if (!cleanRel) return "";
  if (cleanRel.startsWith("/")) return cleanRel.replace(/^\/+/, "");
  const baseParts = String(baseFilePath || "").split("/");
  baseParts.pop();
  const relParts = cleanRel.split("/");
  for (const seg of relParts) {
    if (!seg || seg === ".") continue;
    if (seg === "..") baseParts.pop();
    else baseParts.push(seg);
  }
  return baseParts.join("/");
}

async function resizeImageBlobToDataUrl(blob, maxWidth = 380, quality = 0.84) {
  return await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d", { alpha: false });
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL("image/jpeg", quality));
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("تعذرت قراءة صورة الغلاف."));
    };
    img.src = url;
  });
}

async function extractPdfCoverAndMeta(file) {
  const result = { coverDataUrl: "", totalPages: 0, title: "", authorName: "" };
  try {
    const pdfjs = await loadPdfJs();
    const buf = await file.arrayBuffer();
    const task = pdfjs.getDocument({
      data: new Uint8Array(buf),
      cMapUrl: `${PDFJS_BASE}/cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${PDFJS_BASE}/standard_fonts/`,
      useSystemFonts: true
    });
    const pdfDoc = await task.promise;
    result.totalPages = pdfDoc.numPages || 0;

    const meta = await pdfDoc.getMetadata().catch(() => null);
    if (meta?.info?.Title && String(meta.info.Title).trim().length >= 2) {
      result.title = String(meta.info.Title).trim();
    }
    if (meta?.info?.Author && String(meta.info.Author).trim().length >= 2) {
      result.authorName = String(meta.info.Author).trim();
    }

    const page1 = await pdfDoc.getPage(1);
    const baseVp = page1.getViewport({ scale: 1 });
    const scale = Math.min(1.6, 360 / Math.max(120, baseVp.width));
    const vp = page1.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    const ctx2d = canvas.getContext("2d", { alpha: false });
    ctx2d.fillStyle = "#FFFFFF";
    ctx2d.fillRect(0, 0, canvas.width, canvas.height);

    await page1.render({ canvasContext: ctx2d, viewport: vp }).promise;
    result.coverDataUrl = canvas.toDataURL("image/jpeg", 0.82);

    try {
      pdfDoc.destroy();
    } catch (_) {}
  } catch (_) {}
  return result;
}

async function extractEpubCoverAndMeta(file) {
  const result = { coverDataUrl: "", totalPages: 0, title: "", authorName: "" };
  try {
    const JSZip = await loadJsZip();
    const buf = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(buf);
    const parser = new DOMParser();

    const containerXml = await zip.file("META-INF/container.xml")?.async("string");
    if (!containerXml) return result;

    const cDoc = parser.parseFromString(containerXml, "application/xml");
    const opfPath = cDoc.querySelector("rootfile")?.getAttribute("full-path") || "";
    const opfXml = await zip.file(opfPath)?.async("string");
    if (!opfXml) return result;

    const opfDoc = parser.parseFromString(opfXml, "application/xml");
    const titleEl = opfDoc.getElementsByTagNameNS("*", "title")[0] || opfDoc.querySelector("title");
    const creatorEl = opfDoc.getElementsByTagNameNS("*", "creator")[0] || opfDoc.querySelector("creator");

    if (titleEl?.textContent?.trim()) result.title = titleEl.textContent.trim();
    if (creatorEl?.textContent?.trim()) result.authorName = creatorEl.textContent.trim();

    const spineCount = opfDoc.querySelectorAll("spine > itemref").length;
    if (spineCount > 0) result.totalPages = spineCount;

    const manifestItems = Array.from(opfDoc.querySelectorAll("manifest > item"));
    let coverMetaId = "";
    opfDoc.querySelectorAll("metadata > meta").forEach((m) => {
      if ((m.getAttribute("name") || "").toLowerCase() === "cover") {
        coverMetaId = m.getAttribute("content") || "";
      }
    });

    const coverItem =
      manifestItems.find((it) => (it.getAttribute("properties") || "").includes("cover-image")) ||
      (coverMetaId ? manifestItems.find((it) => it.getAttribute("id") === coverMetaId) : null) ||
      manifestItems.find((it) => {
        const mt = (it.getAttribute("media-type") || "").toLowerCase();
        const id = (it.getAttribute("id") || "").toLowerCase();
        const href = (it.getAttribute("href") || "").toLowerCase();
        return mt.startsWith("image/") && (id.includes("cover") || href.includes("cover"));
      }) ||
      manifestItems.find((it) => (it.getAttribute("media-type") || "").toLowerCase().startsWith("image/"));

    if (coverItem) {
      const href = coverItem.getAttribute("href") || "";
      const fullPath = resolveZipPath(opfPath, href);
      const imgFile = zip.file(fullPath) || zip.file(decodeURIComponent(fullPath));
      if (imgFile) {
        const rawBlob = await imgFile.async("blob");
        const typedBlob = new Blob([rawBlob], { type: coverItem.getAttribute("media-type") || "image/jpeg" });
        result.coverDataUrl = await resizeImageBlobToDataUrl(typedBlob, 360, 0.84).catch(() => "");
      }
    }
  } catch (_) {}
  return result;
}

async function importLocalFilesToVault(fileList, ctx, onDone) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  libState.importing = true;
  let importedCount = 0;
  let failedCount = 0;
  let lastRecord = null;
  try {

  for (const file of files) {
    try {
    const fmt = detectFormatFromFile(file);
    if (!fmt) {
      ctx.showToast(`صيغة الملف «${file.name}» غير مدعومة (يدعم PDF وEPUB وTXT).`, "warning");
      continue;
    }

    if (!(await validateBookMagic(file, fmt))) {
      ctx.showToast(GATEWAY_MSG.corrupt, "warning"); continue;
    }
    const sha256 = await sha256Hex(file);
    const existingBooks = await LocalVault.listLocalBooks().catch(() => []);
    if (sha256 && existingBooks.some((b) => b.sha256 === sha256)) {
      ctx.showToast(GATEWAY_MSG.already, "default"); continue;
    }
    ctx.showToast(`جاري استيراد «${cleanFileTitle(file.name)}» وتجهيز غلافه...`, "default", 2200);

    let extracted = { coverDataUrl: "", totalPages: 0, title: "", authorName: "" };
    if (fmt === "pdf") {
      extracted = await extractPdfCoverAndMeta(file);
    } else if (fmt === "epub") {
      extracted = await extractEpubCoverAndMeta(file);
    }

    const title = extracted.title || cleanFileTitle(file.name);
    const authorName = extracted.authorName || "";

    const saved = await LocalVault.saveLocalBook({
      fileName: file.name,
      format: fmt,
      sizeBytes: file.size || 0,
      fileBlob: file,
      title,
      authorName,
      category: "",
      series: "",
      notes: "",
      coverDataUrl: extracted.coverDataUrl || "",
      origin: "local_device", sha256,
      totalPages: extracted.totalPages || 0,
      lastPage: 1,
      progressPercent: 0
    });

    importedCount += 1;
    lastRecord = saved;
    } catch (err) {
      failedCount += 1;
      ctx.showToast(err?.message || `تعذر استيراد «${file.name}».`, "danger");
    }
  }
  } finally {
    libState.importing = false;
  }
  if (failedCount > 0 && importedCount > 0) {
    ctx.showToast(`تعذر استيراد ${failedCount} من الملفات.`, "warning");
  }
  if (importedCount > 0) {
    haptic("success");
    ctx.showToast(
      importedCount === 1
        ? `تمت إضافة «${lastRecord.title}» إلى مكتبتك المحلية.`
        : `تمت إضافة ${importedCount} كتب إلى مكتبتك المحلية.`,
      "success"
    );
    libState.activeTab = "local";
    onDone?.(lastRecord);
  }
}

/* ============================================================================
 * 3. أدوات فتح أي كتاب (سحابي أو محلي) وبناء بطاقات المكتبة
 * ========================================================================== */

function renderLocalBookCardHtml(lb, ctx) {
  const pct = Math.min(100, Math.max(0, Math.round(Number(lb.progressPercent || 0))));
  const isFav = Store.favorites.includes(lb.id);

  return `
    <article class="book-card" data-open-local="${ctx.escapeHtml(lb.id)}">
      <div class="book-cover-stage">
        ${
          lb.coverDataUrl
            ? `<img class="book-cover-img" src="${ctx.escapeHtml(lb.coverDataUrl)}" alt="${ctx.escapeHtml(lb.title)}" loading="lazy" />`
            : `<div class="book-cover-img quick-peek-fallback">${ctx.escapeHtml(lb.title || lb.fileName)}</div>`
        }
        <span class="book-cover-spine" aria-hidden="true"></span>
        <span class="local-format-pill">${ctx.escapeHtml((lb.format || "PDF").toUpperCase())}</span>
        <button
          type="button"
          class="book-fav-floating ${isFav ? "is-fav" : ""}"
          data-local-fav="${ctx.escapeHtml(lb.id)}"
          aria-label="المفضلة"
        >
          <i data-lucide="heart"></i>
        </button>
        <button
          type="button"
          class="local-edit-floating"
          data-local-read="${ctx.escapeHtml(lb.id)}"
          aria-label="فتح للقراءة مباشرة"
          title="اقرأ الآن"
        >
          <i data-lucide="book-open"></i>
        </button>
      </div>
      <div class="book-card-body">
        <h3 class="book-card-title dir-auto">${ctx.escapeHtml(lb.title || cleanFileTitle(lb.fileName))}</h3>
        <span class="book-card-author" style="cursor:default;">
          <span>${ctx.escapeHtml(lb.authorName || "ملف من جهازك")}</span>
        </span>
        ${
          pct > 0
            ? `<div style="margin-top:4px;"><div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div></div>`
            : ""
        }
        <div class="book-card-meta">
          <span>${ctx.escapeHtml(lb.category || lb.series || formatBytes(lb.sizeBytes))}</span>
          ${pct > 0 ? `<span>${pct}%</span>` : lb.totalPages > 0 ? `<span>${lb.totalPages} ص</span>` : ""}
        </div>
      </div>
    </article>
  `;
}

function openCreateOrRenameShelfSheet(ctx, onChanged, existingShelf = null) {
  const isEdit = Boolean(existingShelf);
  const slot = ctx.openSheet({
    title: isEdit ? "إعادة تسمية الرف" : "إنشاء رف جديد",
    icon: "folder-plus",
    bodyHtml: `
      <form id="form-shelf-manage" style="display:flex;flex-direction:column;gap:12px;">
        <div class="field-group sfq-field" data-sfq-pilot="field-shelf-name">
          <label class="field-label sfq-field__label" for="input-shelf-name">اسم الرف</label>
          <input
            type="text"
            id="input-shelf-name"
            class="field-input sfq-field__input"
            placeholder="مثلاً: روايات الفانتازيا، قراءات السفر، مراجع..."
            value="${ctx.escapeHtml(existingShelf?.name || "")}"
            required
          />
        </div>
        <button type="submit" class="btn btn-primary btn-block">
          <i data-lucide="check"></i>
          <span>${isEdit ? "حفظ الاسم" : "إنشاء الرف"}</span>
        </button>
      </form>
    `
  });

  slot?.querySelector("#input-shelf-name")?.focus();
  slot?.querySelector("#form-shelf-manage")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = slot.querySelector("#input-shelf-name").value.trim();
    if (!name) return;
    await saveShelf({
      id: existingShelf?.id || "",
      name,
      bookIds: existingShelf?.bookIds || []
    });
    haptic("success");
    ctx.closeSheet();
    ctx.showToast(isEdit ? "تم تحديث اسم الرف." : `تم إنشاء رف «${name}».`, "success");
    onChanged?.();
  });
}

function openShelfDetailSheet(shelf, allItemsMap, ctx, onChanged) {
  const renderItems = (slot) => {
    const freshShelf = Store.shelves.find((s) => s.id === shelf.id);
    if (!freshShelf) {
      ctx.closeSheet();
      return;
    }

    const entries = freshShelf.bookIds
      .map((id) => allItemsMap.get(id))
      .filter(Boolean);

    slot.innerHTML = `
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button type="button" class="btn btn-sm btn-ghost" id="btn-shelf-rename">
          <i data-lucide="pencil"></i>
          <span>تغيير الاسم</span>
        </button>
        <button type="button" class="btn btn-sm btn-danger-soft" id="btn-shelf-delete">
          <i data-lucide="trash-2"></i>
          <span>حذف الرف</span>
        </button>
      </div>

      ${
        entries.length === 0
          ? `
        <div class="empty-state-card" style="padding:20px 10px;">
          <div class="empty-state-icon"><i data-lucide="folder-open"></i></div>
          <h3 class="empty-state-title">هذا الرف فارغ حالياً</h3>
          <p class="empty-state-desc">افتح أي كتاب سحابي أو محلي واضغط أيقونة «إضافة لرف» لترتيبه هنا.</p>
        </div>
      `
          : `
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${entries
            .map(
              (item) => `
            <div class="offline-item-card" data-shelf-open="${ctx.escapeHtml(item.id)}" data-shelf-islocal="${item.isLocal ? "1" : "0"}">
              <div class="offline-item-thumb">
                ${
                  item.cover
                    ? `<img src="${ctx.escapeHtml(item.cover)}" alt="" loading="lazy" decoding="async" />`
                    : `<i data-lucide="book-open"></i>`
                }
              </div>
              <div class="offline-item-body">
                <strong class="dir-auto">${ctx.escapeHtml(item.title)}</strong>
                <small class="dir-auto">${ctx.escapeHtml(item.authorName || (item.isLocal ? "كتاب محلي" : "إصدار الدار"))}</small>
              </div>
              <button type="button" class="icon-btn" data-shelf-remove-book="${ctx.escapeHtml(item.id)}" aria-label="إزالة من الرف">
                <i data-lucide="x"></i>
              </button>
            </div>
          `
            )
            .join("")}
        </div>
      `
      }
    `;
    ctx.refreshIcons(slot);

    slot.querySelector("#btn-shelf-rename")?.addEventListener("click", () => {
      openCreateOrRenameShelfSheet(ctx, onChanged, freshShelf);
    });

    slot.querySelector("#btn-shelf-delete")?.addEventListener("click", async () => {
      const ok = await ctx.confirmAction({
        title: "حذف الرف",
        message: `هل أنت متأكد من حذف رف «${freshShelf.name}»؟\nستبقى الكتب نفسها محفوظة في مكتبتك ولن تُحذف.`,
        confirmLabel: "نعم، احذف الرف",
        cancelLabel: "إلغاء",
        danger: true,
        icon: "trash-2"
      });
      if (!ok) return;
      await deleteShelf(freshShelf.id);
      ctx.closeSheet();
      ctx.showToast("تم حذف الرف.", "default");
      onChanged?.();
    });

    slot.querySelectorAll("[data-shelf-open]").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest("[data-shelf-remove-book]")) return;
        const id = row.getAttribute("data-shelf-open");
        const isLocal = row.getAttribute("data-shelf-islocal") === "1";
        ctx.closeSheet();
        ctx.navigate(`${isLocal ? "local-book" : "book"}/${encodeURIComponent(id)}`);
      });
    });

    slot.querySelectorAll("[data-shelf-remove-book]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const bid = btn.getAttribute("data-shelf-remove-book");
        await toggleBookInShelf(freshShelf.id, bid);
        ctx.showToast("أُزيل الكتاب من الرف.", "default", 1800);
        onChanged?.();
        renderItems(slot);
      });
    });
  };

  const slot = ctx.openSheet({
    title: shelf.name,
    icon: "folder",
    bodyHtml: ""
  });
  if (slot) renderItems(slot);
}

/* ============================================================================
 * 4. «مكتبتي» كل كتب السحابة (#library) و«مساحتي» الشخصية (#my-space)
 * ========================================================================== */

/* كل كتب السحابة بلا ملفات محلية؛ شارة كل كتاب تقول: مجاني/متاح لاشتراكك/يحتاج اشتراكاً/غير متاح للقراءة */
function renderSubscriptionHtml(books, ctx) {
  const prog = (b) => Number(Store.readingProgress?.[b.id]?.percent || 0);
  const filters = [
    { id: "all", icon: "layers", label: "الكل" },
    { id: "readable", icon: "book-open-check", label: "متاح لي" },
    { id: "reading", icon: "book-open-check", label: "أقرؤه حالياً" },
    { id: "unread", icon: "sparkles", label: "لم أبدأه" },
    { id: "finished", icon: "check-circle-2", label: "أنهيته" }
  ];
  const shown = [...books].sort((a,b)=>(canReadBookFull(b)?1:0)-(canReadBookFull(a)?1:0) || prog(b)-prog(a)).filter((b) =>
    libState.subFilter === "readable" ? canReadBookFull(b)
    : libState.subFilter === "reading" ? prog(b) > 0 && prog(b) < 100
    : libState.subFilter === "unread" ? prog(b) === 0
    : libState.subFilter === "finished" ? prog(b) >= 100
    : true);
  const cards = shown.map((book) => {
    const cover = getBookCoverUrl(book);
    const pct = Math.min(100, Math.round(prog(book)));
    return `
    <article class="book-card" data-sub-book="${ctx.escapeHtml(book.id)}" role="button" tabindex="0">
      <div class="book-cover-stage">
        ${cover ? `<img class="book-cover-img" src="${ctx.escapeHtml(cover)}" alt="${ctx.escapeHtml(book.title)}" loading="lazy" decoding="async" />`
                : `<div class="book-cover-img quick-peek-fallback">${ctx.escapeHtml(book.title)}</div>`}
        <span class="book-cover-spine" aria-hidden="true"></span>
      </div>
      <div class="book-card-body">
        <h3 class="book-card-title dir-auto">${ctx.escapeHtml(book.title)}</h3>
        <span class="book-card-author"><span>${ctx.escapeHtml(book.authorName)}</span></span>
        ${pct > 0 ? `<div style="margin-top:4px;"><div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div></div>` : ""}
        <div class="book-card-meta">
          <span class="stat-pill readable-state-pill"><i data-lucide="${canReadBookFull(book) ? "book-open-check" : "lock"}"></i><span>${book.isFree ? "مجاني" : canReadBookFull(book) ? "متاح لاشتراكك" : book.hasEbook === false ? "غير متاح للقراءة" : "يحتاج اشتراكاً"}</span></span>
          <span>${ctx.escapeHtml(book.category || "إصدار")}</span>
        </div>
      </div>
    </article>`;
  }).join("");
  return `
    <div class="chips-scroll" role="tablist" aria-label="تصفية مكتبتي">
      ${filters.map((x) => `<button type="button" class="filter-chip ${libState.subFilter === x.id ? "active" : ""}" data-sub-filter="${x.id}"><i data-lucide="${x.icon}"></i><span>${x.label}</span></button>`).join("")}
    </div>
    ${shown.length ? `<div class="books-grid">${cards}</div>` : `
      <div class="empty-state-card glass-surface">
        <div class="empty-state-icon"><i data-lucide="library"></i></div>
        <h3 class="empty-state-title">${books.length ? "لا توجد كتب في هذا التصنيف" : "لا توجد كتب في السحابة بعد"}</h3>
        <p class="empty-state-desc">${books.length ? "جرّب تصنيفاً آخر من فلاتر مكتبتي." : "ستظهر هنا كل كتب الدار السحابية فور توفرها."}</p>
        <button type="button" class="btn btn-primary" id="btn-sub-empty-cta">
          <i data-lucide="${books.length ? "compass" : "crown"}"></i>
          <span>${books.length ? "تصفح اكتشف" : "عرض الاشتراكات والباقات"}</span>
        </button>
      </div>`}`;
}
function bindSubscriptionGrid(container, books, ctx, refreshView) {
  container.querySelectorAll("[data-sub-filter]").forEach((btn) =>
    btn.addEventListener("click", () => { haptic("light"); libState.subFilter = btn.getAttribute("data-sub-filter"); refreshView(); }));
  container.querySelectorAll("[data-sub-book]").forEach((card) =>
    card.addEventListener("click", () => ctx.navigate(`book/${encodeURIComponent(card.getAttribute("data-sub-book"))}`)));
  container.querySelector("#btn-sub-empty-cta")?.addEventListener("click", () =>
    ctx.navigate(books.length ? "discover" : "subscriptions"));
}


export async function renderLibrary(container, ctx, params) {
  libState.mode = "cloud";
  return renderLibraryMode(container, ctx, params);
}
export async function renderMySpace(container, ctx, params) {
  libState.mode = "space";
  return renderLibraryMode(container, ctx, params);
}
async function renderLibraryMode(container, ctx, params) {
  if (params?.get("tab")) {
    const requestedTab = params.get("tab");
    libState.activeTab = ["reading","local","saved","offline","shelves","marks"].includes(requestedTab) ? requestedTab : "reading";
  }

  const [localBooks, offlineCloudBooks, offlineEpisodes] = await Promise.all([
    LocalVault.listLocalBooks().catch(() => []),
    LocalVault.listOfflineCloudBooks().catch(() => []),
    LocalVault.listOfflineEpisodes().catch(() => [])
  ]);

  const visibleCloudBooks = getVisibleBooks();
  const cloudById = new Map(visibleCloudBooks.map((b) => [b.id, b]));
  const localById = new Map(localBooks.map((lb) => [lb.id, lb]));

  // تجميع الكتب قيد القراءة (سحابي + محلي) مرتبة حسب آخر تفاعل
  const inProgressList = [];
  Object.entries(Store.readingProgress || {}).forEach(([bookId, prog]) => {
    const pct = Number(prog?.percent || 0);
    if (pct <= 0) return;
    const cb = cloudById.get(bookId);
    if (!cb && prog.title) {
      /* تقدم كتاب سحابي غير ظاهر في الكتالوج الحالي يبقى في مساحتي */
      inProgressList.push({
        id: bookId, isLocal: false, title: prog.title,
        authorName: prog.authorName || "", cover: prog.cover || "",
        percent: Math.min(100, Math.round(pct)), page: Number(prog.page || 1),
        updatedAtMs: Number(prog.updatedAtMs || 0), raw: null
      });
    }
    if (cb) {
      inProgressList.push({
        id: cb.id,
        isLocal: false,
        title: cb.title,
        authorName: cb.authorName,
        cover: getBookCoverUrl(cb),
        percent: Math.min(100, Math.round(pct)),
        page: Number(prog.page || 1),
        updatedAtMs: Number(prog.updatedAtMs || 0),
        raw: cb
      });
    }
  });

  localBooks.forEach((lb) => {
    const pct = Number(lb.progressPercent || 0);
    if (pct > 0 || Number(lb.lastPage || 1) > 1) {
      inProgressList.push({
        id: lb.id,
        isLocal: true,
        title: lb.title || cleanFileTitle(lb.fileName),
        authorName: lb.authorName || "ملف من جهازك",
        cover: lb.coverDataUrl || "",
        percent: Math.min(100, Math.max(1, Math.round(pct))),
        page: Number(lb.lastPage || 1),
        updatedAtMs: Number(lb.updatedAtMs || 0),
        raw: lb
      });
    }
  });
  inProgressList.sort((a, b) => b.updatedAtMs - a.updatedAtMs);

  const podcastHistory = isKidsModeActive() ? [] : getRecentPodcastHistory({ limitCount: 40, includeCompleted: true });
  const podcastSubs = isKidsModeActive() ? [] : (Store.podcastSubscriptions || []);
  const totalOfflineCount = offlineCloudBooks.length + (isKidsModeActive() ? 0 : offlineEpisodes.length);
  const marksCount = Store.bookmarksAndHighlights.filter(
    (m) => !(isKidsModeActive() && m.kind === "audio_moment")
  ).length;

  const isSpace = libState.mode === "space";
  const subscriptionBooks = visibleCloudBooks; // مكتبتي: كل كتب السحابة، لا المحلية ولا البودكاست
  container.innerHTML = `
    <div class="page-stack">
      <section class="greeting-strip">
        <div class="space-head">
          <div style="min-width:0;">
            <h1 class="greeting-title">${isSpace ? "مساحتي" : "مكتبتي"}</h1>
            <p class="greeting-subtitle">${isSpace
              ? "تنزيلاتك وملفات جهازك واقتباساتك وتقدمك — أكمل من حيث توقفت"
              : "كل كتب الدار السحابية — المتاح لاشتراكك أولاً"}</p>
          </div>
          ${isSpace ? `<button type="button" class="btn btn-primary btn-lib-import" id="btn-lib-import-top" aria-label="استيراد من Google Drive أو الجهاز" title="استيراد من Google Drive أو الجهاز">
            <i data-lucide="file-plus-2"></i>
            <span>استيراد</span>
          </button>` : ""}
        </div>
        <input type="file" id="input-lib-local-files" accept=".pdf,.epub,.txt,application/pdf,application/epub+zip,text/plain" multiple class="hidden" />
      </section>
      ${isSpace ? "" : renderSubscriptionHtml(subscriptionBooks, ctx)}

      ${isSpace ? `
      <!-- تبويبات مساحتي -->
      <div class="chips-scroll" role="tablist">
        <button type="button" class="filter-chip ${libState.activeTab === "reading" ? "active" : ""}" data-lib-tab="reading">
          <i data-lucide="book-open-check"></i>
          <span>أكمل وتقدمي (${inProgressList.length + podcastHistory.filter((x) => !x.completed).length})</span>
        </button>
        <button type="button" class="filter-chip ${libState.activeTab === "local" ? "active" : ""}" data-lib-tab="local">
          <i data-lucide="hard-drive"></i>
          <span>ملفاتي المحلية (${localBooks.length})</span>
        </button>
        <button type="button" class="filter-chip ${libState.activeTab === "saved" ? "active" : ""}" data-lib-tab="saved">
          <i data-lucide="heart"></i>
          <span>المفضلة ولاحقاً (${Store.favorites.length + Store.readLater.length})</span>
        </button>
        <button type="button" class="filter-chip ${libState.activeTab === "offline" ? "active" : ""}" data-lib-tab="offline">
          <i data-lucide="wifi-off"></i>
          <span>المنزّلة (${totalOfflineCount})</span>
        </button>
        <button type="button" class="filter-chip ${libState.activeTab === "shelves" ? "active" : ""}" data-lib-tab="shelves">
          <i data-lucide="folder"></i>
          <span>الرفوف (${Store.shelves.length})</span>
        </button>
        <button type="button" class="filter-chip ${libState.activeTab === "marks" ? "active" : ""}" data-lib-tab="marks">
          <i data-lucide="highlighter"></i>
          <span>اقتباساتي وإشاراتي (${marksCount})</span>
        </button>
      </div>` : ""}

      <div id="library-tab-slot"></div>
    </div>
  `;

  ctx.refreshIcons(container);

  const fileInput = container.querySelector("#input-lib-local-files");
  container.querySelector("#btn-lib-import-top")?.addEventListener("click", async () => {
    const picked = await pickAndImportBooks().catch(() => null);
    if (picked) { renderLibraryMode(container, ctx); return; }
    fileInput?.click();
  });
  fileInput?.addEventListener("change", async (e) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    try {
      await importLocalFilesToVault(files, ctx, () => renderLibraryMode(container, ctx));
    } finally {
      fileInput.value = "";
    }
  });

  container.querySelectorAll("[data-lib-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("light");
      libState.activeTab = btn.getAttribute("data-lib-tab");
      renderLibraryMode(container, ctx);
    });
  });

  const slot = container.querySelector("#library-tab-slot");
  const refreshView = () => renderLibraryMode(container, ctx);

  // بناء فهرس موحّد للرفوف (سحابي + محلي)
  const unifiedMap = new Map();
  visibleCloudBooks.forEach((b) => {
    unifiedMap.set(b.id, {
      id: b.id,
      isLocal: false,
      title: b.title,
      authorName: b.authorName,
      cover: getBookCoverUrl(b)
    });
  });
  localBooks.forEach((lb) => {
    unifiedMap.set(lb.id, {
      id: lb.id,
      isLocal: true,
      title: lb.title || cleanFileTitle(lb.fileName),
      authorName: lb.authorName || "ملف محلي",
      cover: lb.coverDataUrl || ""
    });
  });

  if (!isSpace) {
    bindSubscriptionGrid(container, subscriptionBooks, ctx, refreshView);
  } else if (libState.activeTab === "reading") {
    renderReadingTab(slot, inProgressList, ctx, refreshView, podcastHistory, podcastSubs);
  } else if (libState.activeTab === "local") {
    renderLocalBooksTab(slot, localBooks, ctx, fileInput, refreshView);
  } else if (libState.activeTab === "saved") {
    renderSavedTab(slot, cloudById, localById, ctx, refreshView);
  } else if (libState.activeTab === "offline") {
    renderOfflineTab(slot, offlineCloudBooks, offlineEpisodes, cloudById, ctx, refreshView);
  } else if (libState.activeTab === "shelves") {
    renderShelvesTab(slot, unifiedMap, ctx, refreshView);
  } else if (libState.activeTab === "marks") {
    renderMarksTab(slot, cloudById, localById, ctx, refreshView);
  }
}

function fmtListenTime(sec) {
  const m = Math.floor(Number(sec || 0) / 60);
  return m >= 60 ? `${Math.floor(m / 60)} س ${m % 60} د` : `${m} د`;
}
function renderReadingTab(slot, items, ctx, refreshView, podcastHistory = [], podcastSubs = []) {
  if (items.length === 0 && podcastHistory.length === 0 && podcastSubs.length === 0) {
    slot.innerHTML = `
      <div class="empty-state-card glass-surface">
        <div class="empty-state-icon"><i data-lucide="book-open"></i></div>
        <h3 class="empty-state-title">لا توجد كتب قيد القراءة حالياً</h3>
        <p class="empty-state-desc">ابدأ قراءة أي كتاب من إصدارات الدار أو استورد كتاباً من جهازك ليظهر تقدمك هنا.</p>
        <button type="button" class="btn btn-primary" id="btn-reading-go-discover">
          <i data-lucide="compass"></i>
          <span>تصفح الكتب</span>
        </button>
      </div>
    `;
    ctx.refreshIcons(slot);
    slot.querySelector("#btn-reading-go-discover")?.addEventListener("click", () => ctx.navigate("discover"));
    return;
  }

  const podHtml = podcastHistory.length ? `
      <div class="section-head" style="margin:6px 0 0;"><div class="section-title-group">
        <i data-lucide="podcast" class="section-title-icon"></i>
        <h2 class="section-title">أكمل الاستماع</h2>
      </div></div>
      ${podcastHistory.map((item, idx) => {
        const dur = Number(item.duration || 0), cur = Number(item.currentTime || 0);
        const pct = item.completed ? 100 : dur > 0 ? Math.min(99, Math.max(2, Math.round((cur / dur) * 100))) : 0;
        return `
        <article class="offline-item-card" data-pod-hist-idx="${idx}">
          <div class="offline-item-thumb">
            ${item.artwork ? `<img src="${ctx.escapeHtml(item.artwork)}" alt="" loading="lazy" decoding="async" />` : `<i data-lucide="podcast"></i>`}
          </div>
          <div class="offline-item-body">
            <strong class="dir-auto">${ctx.escapeHtml(item.episodeTitle || "حلقة بودكاست")}</strong>
            <small class="dir-auto">${ctx.escapeHtml(item.podcastTitle || "بودكاست")} • ${item.completed ? "أنهيتها" : `توقفت عند ${fmtListenTime(cur)}${dur ? ` من ${fmtListenTime(dur)}` : ""}`} (${pct}%)</small>
            <div style="margin-top:4px;"><div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div></div>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-pod-hist-resume="${idx}">
            <i data-lucide="play"></i><span>${item.completed ? "إعادة" : "أكمل"}</span>
          </button>
        </article>`;
      }).join("")}` : "";
  const subsHtml = podcastSubs.length ? `
      <div class="section-head" style="margin:6px 0 0;"><div class="section-title-group">
        <i data-lucide="heart" class="section-title-icon"></i>
        <h2 class="section-title">اشتراكات البودكاست (${podcastSubs.length})</h2>
      </div></div>
      <div class="chips-scroll" style="padding:0;">
        ${podcastSubs.map((sub) => `
          <button type="button" class="filter-chip" data-space-sub="${ctx.escapeHtml(sub.id)}">
            <i data-lucide="podcast"></i><span class="dir-auto">${ctx.escapeHtml(sub.title || "بودكاست")}</span>
          </button>`).join("")}
      </div>` : "";

  slot.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:10px;">
      ${items.length ? `<div class="section-head" style="margin:0;"><div class="section-title-group">
        <i data-lucide="book-open-check" class="section-title-icon"></i>
        <h2 class="section-title">أكمل القراءة</h2>
      </div></div>` : ""}
      ${items
        .map(
          (item, idx) => `
        <article class="offline-item-card" data-prog-idx="${idx}">
          <div class="offline-item-thumb">
            ${item.cover ? `<img src="${ctx.escapeHtml(item.cover)}" alt="" loading="lazy" decoding="async" />` : `<i data-lucide="book-open"></i>`}
          </div>
          <div class="offline-item-body">
            <strong class="dir-auto">${ctx.escapeHtml(item.title)}</strong>
            <small class="dir-auto">${ctx.escapeHtml(item.authorName)} • صفحة ${item.page} (${item.percent}%)</small>
            <div style="margin-top:4px;">
              <div class="progress-track"><div class="progress-fill" style="width:${item.percent}%"></div></div>
            </div>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-prog-resume="${idx}">
            <i data-lucide="play"></i>
            <span>أكمل</span>
          </button>
        </article>
      `
        )
        .join("")}
      ${podHtml}
      ${subsHtml}
    </div>
  `;
  ctx.refreshIcons(slot);

  slot.querySelectorAll("[data-pod-hist-idx]").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.closest("[data-pod-hist-resume]")) return;
      const item = podcastHistory[Number(row.getAttribute("data-pod-hist-idx"))];
      if (item) ctx.navigate(`episode/${encodeURIComponent(item.episodeId)}`);
    });
  });
  slot.querySelectorAll("[data-pod-hist-resume]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const item = podcastHistory[Number(btn.getAttribute("data-pod-hist-resume"))];
      if (!item) return;
      const ep = {
        id: item.episodeId, podcastId: item.podcastId || "",
        podcastTitle: item.podcastTitle || "بودكاست",
        title: item.episodeTitle || "حلقة بودكاست",
        artwork: item.artwork || "", audioUrl: item.audioUrl || "",
        feedUrl: item.feedUrl || "", durationSec: Number(item.duration || 0), timestamps: []
      };
      ctx.navigate(`episode/${encodeURIComponent(ep.id)}`);
      await ctx.Engines?.podcast?.player?.playEpisode?.(ep, { ctx });
    });
  });
  slot.querySelectorAll("[data-space-sub]").forEach((btn) =>
    btn.addEventListener("click", () => ctx.navigate(`podcast/${encodeURIComponent(btn.getAttribute("data-space-sub"))}`)));

  slot.querySelectorAll("[data-prog-idx]").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.closest("[data-prog-resume]")) return;
      const item = items[Number(row.getAttribute("data-prog-idx"))];
      if (!item) return;
      ctx.navigate(`${item.isLocal ? "local-book" : "book"}/${encodeURIComponent(item.id)}`);
    });
  });

  slot.querySelectorAll("[data-prog-resume]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const item = items[Number(btn.getAttribute("data-prog-resume"))];
      if (!item) return;
      if (item.isLocal) {
        ctx.openReader({ source: "local", localBook: item.raw, startPage: item.page });
      } else if (!item.raw) {
        ctx.navigate(`book/${encodeURIComponent(item.id)}`);
      } else {
        ctx.openReader({
          source: "cloud",
          book: item.raw,
          startPage: item.page,
          previewOnly: !canReadBookFull(item.raw)
        });
      }
    });
  });
}

function renderLocalBooksTab(slot, localBooks, ctx, fileInput, refreshView) {
  slot.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <section class="library-import-banner" id="local-drop-zone">
        <div class="library-import-info">
          <span class="library-import-icon"><i data-lucide="upload-cloud"></i></span>
          <div class="library-import-text">
            <strong>استيراد من Google Drive أو الجهاز</strong>
            <small>يدعم PDF وEPUB وTXT — يولّد الغلاف تلقائياً ويحفظها بخصوصية تامة على جهازك فقط</small>
          </div>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="btn-local-pick-files">
          <i data-lucide="folder-plus"></i>
          <span>اختر ملفات</span>
        </button>
      </section>

      ${
        localBooks.length === 0
          ? `
        <div class="empty-state-card glass-surface">
          <div class="empty-state-icon"><i data-lucide="file-text"></i></div>
          <h3 class="empty-state-title">لا توجد كتب محلية بعد</h3>
          <p class="empty-state-desc">أضف ملفاتك الخاصة لتقرأها داخل القارئ الاحترافي وتعدّل أغلفتها ومؤلفيها وترتبها في رفوفك.</p>
        </div>
      `
          : `
        <div class="books-grid">
          ${localBooks.map((lb) => renderLocalBookCardHtml(lb, ctx)).join("")}
        </div>
      `
      }
    </div>
  `;
  ctx.refreshIcons(slot);

  const dropZone = slot.querySelector("#local-drop-zone");
  slot.querySelector("#btn-local-pick-files")?.addEventListener("click", async () => {
    const picked = await pickAndImportBooks().catch(() => null);
    if (picked) { refreshView(); return; }
    fileInput?.click();
  });

  if (dropZone) {
    dropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropZone.classList.add("drag-over");
    });
    dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag-over"));
    dropZone.addEventListener("drop", async (e) => {
      e.preventDefault();
      dropZone.classList.remove("drag-over");
      if (e.dataTransfer?.files?.length) {
        await importLocalFilesToVault(e.dataTransfer.files, ctx, refreshView);
      }
    });
  }

  const byId = new Map(localBooks.map((lb) => [lb.id, lb]));

  slot.querySelectorAll("[data-open-local]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest("[data-local-fav]") || e.target.closest("[data-local-read]")) return;
      haptic("light");
      ctx.navigate(`local-book/${encodeURIComponent(card.getAttribute("data-open-local"))}`);
    });
  });

  slot.querySelectorAll("[data-local-read]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const lb = byId.get(btn.getAttribute("data-local-read"));
      if (lb) ctx.openReader({ source: "local", localBook: lb });
    });
  });

  slot.querySelectorAll("[data-local-fav]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      haptic("light");
      const id = btn.getAttribute("data-local-fav");
      const added = await toggleFavoriteBook(id);
      btn.classList.toggle("is-fav", added);
      ctx.showToast(added ? "أُضيف إلى المفضلة." : "أُزيل من المفضلة.", "success", 1800);
    });
  });
}

function renderSavedTab(slot, cloudById, localById, ctx, refreshView) {
  const targetIds = libState.savedSubTab === "read_later" ? Store.readLater : Store.favorites;
  const resolved = targetIds
    .map((id) => {
      if (cloudById.has(id)) return { isLocal: false, book: cloudById.get(id) };
      if (localById.has(id)) return { isLocal: true, localBook: localById.get(id) };
      return null;
    })
    .filter(Boolean);

  slot.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <div class="chips-scroll" style="padding:0;">
        <button type="button" class="filter-chip chip-compact ${libState.savedSubTab === "favorites" ? "active" : ""}" data-saved-sub="favorites">
          <i data-lucide="heart"></i>
          <span>المفضلة (${Store.favorites.length})</span>
        </button>
        <button type="button" class="filter-chip chip-compact ${libState.savedSubTab === "read_later" ? "active" : ""}" data-saved-sub="read_later">
          <i data-lucide="bookmark"></i>
          <span>القراءة لاحقاً (${Store.readLater.length})</span>
        </button>
      </div>

      ${
        resolved.length === 0
          ? `
        <div class="empty-state-card glass-surface">
          <div class="empty-state-icon"><i data-lucide="${libState.savedSubTab === "favorites" ? "heart" : "bookmark"}"></i></div>
          <h3 class="empty-state-title">القائمة فارغة حالياً</h3>
          <p class="empty-state-desc">أضف الكتب التي تثير اهتمامك لتجدها هنا بسرعة في أي وقت.</p>
        </div>
      `
          : `
        <div class="books-grid">
          ${resolved
            .map((entry) =>
              entry.isLocal
                ? renderLocalBookCardHtml(entry.localBook, ctx)
                : ctx.renderBookCardHtml(entry.book, { mode: "grid", showProgress: true })
            )
            .join("")}
        </div>
      `
      }
    </div>
  `;
  ctx.refreshIcons(slot);

  slot.querySelectorAll("[data-saved-sub]").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("light");
      libState.savedSubTab = btn.getAttribute("data-saved-sub");
      renderSavedTab(slot, cloudById, localById, ctx, refreshView);
    });
  });

  slot.querySelectorAll("[data-open-book]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest("[data-toggle-fav]") || e.target.closest("[data-open-author]")) return;
      ctx.navigate(`book/${encodeURIComponent(card.getAttribute("data-open-book"))}`);
    });
  });

  slot.querySelectorAll("[data-open-author]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      ctx.navigate(`author/${encodeURIComponent(btn.getAttribute("data-open-author"))}`);
    });
  });

  slot.querySelectorAll("[data-toggle-fav], [data-local-fav]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (btn.disabled) return;
      const id = btn.getAttribute("data-toggle-fav") || btn.getAttribute("data-local-fav");
      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");
      try {
        const res = await toggleFavoriteBook(id);
        ctx.showToast((res === true || res?.added) ? "أُضيف إلى المفضلة." : "أُزيل من المفضلة.", "default", 2000);
        refreshView();
      } catch (err) {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
        ctx.showToast(err?.message || "تعذر تحديث المفضلة حالياً.", "danger");
      }
    });
  });

  slot.querySelectorAll("[data-open-local]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest("[data-local-fav]") || e.target.closest("[data-local-read]")) return;
      ctx.navigate(`local-book/${encodeURIComponent(card.getAttribute("data-open-local"))}`);
    });
  });

  slot.querySelectorAll("[data-local-read]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const lb = localById.get(btn.getAttribute("data-local-read"));
      if (lb) ctx.openReader({ source: "local", localBook: lb });
    });
  });
}

function renderOfflineTab(slot, offlineBooks, offlineEpisodes, cloudById, ctx, refreshView) {
  const showPods = !isKidsModeActive();
  const visibleEps = showPods ? offlineEpisodes : [];
  const totalBytes =
    offlineBooks.reduce((s, b) => s + Number(b.sizeBytes || 0), 0) +
    visibleEps.reduce((s, e) => s + Number(e.sizeBytes || 0), 0);

  if (offlineBooks.length === 0 && visibleEps.length === 0) {
    slot.innerHTML = `
      <div class="empty-state-card glass-surface">
        <div class="empty-state-icon"><i data-lucide="wifi-off"></i></div>
        <h3 class="empty-state-title">لا توجد محفوظات أوفلاين</h3>
        <p class="empty-state-desc">احفظ كتبك وحلقاتك المفضلة لتقرأ وتستمع في أي مكان بدون اتصال بالإنترنت.</p>
      </div>
    `;
    ctx.refreshIcons(slot);
    return;
  }

  slot.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:16px;">
      <div style="font-size:0.84rem;color:var(--text-secondary);">
        إجمالي المساحة المحفوظة أوفلاين: <strong>${formatBytes(totalBytes)}</strong>
      </div>

      ${
        offlineBooks.length > 0
          ? `
        <section style="display:flex;flex-direction:column;gap:10px;">
          <div class="section-head" style="margin-bottom:0;">
            <div class="section-title-group">
              <i data-lucide="book-down" class="section-title-icon"></i>
              <h2 class="section-title">كتب محفوظة (${offlineBooks.length})</h2>
            </div>
          </div>
          ${offlineBooks
            .map(
              (ob) => `
            <article class="offline-item-card" data-open-off-book="${ctx.escapeHtml(ob.bookId)}">
              <div class="offline-item-thumb">
                ${ob.coverUrl ? `<img src="${ctx.escapeHtml(ob.coverUrl)}" alt="" loading="lazy" decoding="async" />` : `<i data-lucide="book-open"></i>`}
              </div>
              <div class="offline-item-body">
                <strong class="dir-auto">${ctx.escapeHtml(ob.title || "كتاب محفوظ")}</strong>
                <small class="dir-auto">${ctx.escapeHtml(ob.authorName || "")} • ${formatBytes(ob.sizeBytes)}</small>
              </div>
              <button type="button" class="btn btn-primary btn-sm" data-read-off-book="${ctx.escapeHtml(ob.bookId)}">اقرأ</button>
              <button type="button" class="icon-btn" data-del-off-book="${ctx.escapeHtml(ob.bookId)}" aria-label="حذف النسخة">
                <i data-lucide="trash-2"></i>
              </button>
            </article>
          `
            )
            .join("")}
        </section>
      `
          : ""
      }

      ${
        visibleEps.length > 0
          ? `
        <section style="display:flex;flex-direction:column;gap:10px;">
          <div class="section-head" style="margin-bottom:0;">
            <div class="section-title-group">
              <i data-lucide="podcast" class="section-title-icon"></i>
              <h2 class="section-title">حلقات بودكاست محفوظة (${visibleEps.length})</h2>
            </div>
          </div>
          ${visibleEps
            .map(
              (ep) => `
            <article class="offline-item-card" data-open-off-ep="${ctx.escapeHtml(ep.episodeId)}">
              <div class="offline-item-thumb" style="height:56px;width:56px;">
                ${ep.artwork ? `<img src="${ctx.escapeHtml(ep.artwork)}" alt="" loading="lazy" decoding="async" />` : `<i data-lucide="podcast"></i>`}
              </div>
              <div class="offline-item-body">
                <strong class="dir-auto">${ctx.escapeHtml(ep.title)}</strong>
                <small class="dir-auto">${ctx.escapeHtml(ep.podcastTitle || "")} • ${formatBytes(ep.sizeBytes)}</small>
              </div>
              <button type="button" class="icon-btn" data-del-off-ep="${ctx.escapeHtml(ep.episodeId)}" aria-label="حذف الحلقة">
                <i data-lucide="trash-2"></i>
              </button>
            </article>
          `
            )
            .join("")}
        </section>
      `
          : ""
      }
    </div>
  `;
  ctx.refreshIcons(slot);

  slot.querySelectorAll("[data-open-off-book]").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      ctx.navigate(`book/${encodeURIComponent(row.getAttribute("data-open-off-book"))}`);
    });
  });

  slot.querySelectorAll("[data-read-off-book]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.getAttribute("data-read-off-book");
      const ob = offlineBooks.find((x) => x.bookId === id);
      const bookObj = cloudById.get(id) || {
        id,
        title: ob?.title || "كتاب محفوظ",
        authorName: ob?.authorName || "",
        coverUrl: ob?.coverUrl || "",
        format: ob?.format || "pdf",
        hasEbook: true, // نسخة محفوظة على الجهاز تثبت وجود الملف
        // لا نفترض مجانية كتاب غائب عن الكتالوج؛ ختم الاستحقاق يقرر
        isFree: false
      };
      ctx.openReader({ source: "cloud", book: bookObj, previewOnly: false });
    });
  });

  slot.querySelectorAll("[data-del-off-book]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const id = btn.getAttribute("data-del-off-book");
      const ob = offlineBooks.find((x) => x.bookId === id);
      const ok = await ctx.confirmAction({
        title: "حذف الكتاب المحفوظ",
        message: `هل أنت متأكد من حذف النسخة المحفوظة من «${ob?.title || "هذا الكتاب"}» (${formatBytes(ob?.sizeBytes)}) من جهازك؟`,
        confirmLabel: "نعم، احذف",
        cancelLabel: "إلغاء",
        danger: true,
        icon: "trash-2"
      });
      if (!ok) return;
      await LocalVault.deleteOfflineCloudBook(id);
      ctx.showToast("تم حذف النسخة المحفوظة.", "default");
      refreshView();
    });
  });

  slot.querySelectorAll("[data-open-off-ep]").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      ctx.navigate(`episode/${encodeURIComponent(row.getAttribute("data-open-off-ep"))}`);
    });
  });

  slot.querySelectorAll("[data-del-off-ep]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const id = btn.getAttribute("data-del-off-ep");
      const ep = visibleEps.find((x) => x.episodeId === id);
      const ok = await ctx.confirmAction({
        title: "حذف الحلقة المحفوظة",
        message: `هل أنت متأكد من حذف «${ep?.title || "هذه الحلقة"}» (${formatBytes(ep?.sizeBytes)}) من جهازك؟`,
        confirmLabel: "نعم، احذف",
        cancelLabel: "إلغاء",
        danger: true,
        icon: "trash-2"
      });
      if (!ok) return;
      await LocalVault.deleteOfflineEpisode(id);
      ctx.showToast("تم حذف الحلقة المحفوظة.", "default");
      refreshView();
    });
  });
}

function renderShelvesTab(slot, unifiedMap, ctx, refreshView) {
  slot.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
        <span style="font-size:0.86rem;color:var(--text-secondary);">رتّب كتبك السحابية والمحلية في قوائم ورفوف مخصصة</span>
        <button type="button" class="btn btn-primary btn-sm" id="btn-create-shelf-now">
          <i data-lucide="folder-plus"></i>
          <span>رف جديد</span>
        </button>
      </div>

      ${
        Store.shelves.length === 0
          ? `
        <div class="empty-state-card glass-surface">
          <div class="empty-state-icon"><i data-lucide="folder"></i></div>
          <h3 class="empty-state-title">لم تنشئ رفوفاً بعد</h3>
          <p class="empty-state-desc">أنشئ رفاً خاصاً مثل «مفضلات العام» أو «قراءات البر» لجمع كتبك فيه.</p>
        </div>
      `
          : `
        <div class="shelves-grid">
          ${Store.shelves
            .map((s) => {
              const items = s.bookIds.map((id) => unifiedMap.get(id)).filter(Boolean);
              return `
                <article class="shelf-folder-card" data-open-shelf="${ctx.escapeHtml(s.id)}">
                  <div class="shelf-folder-head">
                    <span class="shelf-folder-title">
                      <i data-lucide="folder"></i>
                      <span>${ctx.escapeHtml(s.name)}</span>
                    </span>
                    <span class="stat-pill neutral">${items.length} كتاب</span>
                  </div>
                  ${
                    items.length > 0
                      ? `
                    <div class="shelf-mini-covers">
                      ${items
                        .slice(0, 8)
                        .map(
                          (it) => `
                        <div class="shelf-mini-cover" title="${ctx.escapeHtml(it.title)}">
                          ${it.cover ? `<img src="${ctx.escapeHtml(it.cover)}" alt="" loading="lazy" decoding="async" />` : ctx.escapeHtml(it.title.slice(0, 18))}
                        </div>
                      `
                        )
                        .join("")}
                    </div>
                  `
                      : `<small style="color:var(--text-muted);font-size:0.8rem;">اضغط لإدارة الرف</small>`
                  }
                </article>
              `;
            })
            .join("")}
        </div>
      `
      }
    </div>
  `;
  ctx.refreshIcons(slot);

  slot.querySelector("#btn-create-shelf-now")?.addEventListener("click", () => {
    openCreateOrRenameShelfSheet(ctx, refreshView);
  });

  slot.querySelectorAll("[data-open-shelf]").forEach((card) => {
    card.addEventListener("click", () => {
      const sid = card.getAttribute("data-open-shelf");
      const shelf = Store.shelves.find((s) => s.id === sid);
      if (shelf) openShelfDetailSheet(shelf, unifiedMap, ctx, refreshView);
    });
  });
}

function renderMarksTab(slot, cloudById, localById, ctx, refreshView) {
  const allMarks = Store.bookmarksAndHighlights.filter((m) => {
    if (isKidsModeActive() && m.kind === "audio_moment") return false;
    if (libState.marksFilter !== "all" && m.kind !== libState.marksFilter) return false;
    return true;
  });

  slot.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <div class="chips-scroll" style="padding:0;">
        <button type="button" class="filter-chip chip-compact ${libState.marksFilter === "all" ? "active" : ""}" data-mf="all">الكل</button>
        <button type="button" class="filter-chip chip-compact ${libState.marksFilter === "highlight" ? "active" : ""}" data-mf="highlight">
          <i data-lucide="highlighter"></i>
          <span>التظليلات والاقتباسات</span>
        </button>
        <button type="button" class="filter-chip chip-compact ${libState.marksFilter === "bookmark" ? "active" : ""}" data-mf="bookmark">
          <i data-lucide="bookmark"></i>
          <span>العلامات المرجعية</span>
        </button>
        ${
          !isKidsModeActive()
            ? `
          <button type="button" class="filter-chip chip-compact ${libState.marksFilter === "audio_moment" ? "active" : ""}" data-mf="audio_moment">
            <i data-lucide="podcast"></i>
            <span>اللحظات الصوتية</span>
          </button>
        `
            : ""
        }
      </div>

      ${
        allMarks.length === 0
          ? `
        <div class="empty-state-card glass-surface">
          <div class="empty-state-icon"><i data-lucide="bookmark-check"></i></div>
          <h3 class="empty-state-title">لا توجد إشارات محفوظة هنا</h3>
          <p class="empty-state-desc">ظلّل عباراتك المفضلة أثناء القراءة أو احفظ لحظات البودكاست المميزة لتجدها مصنّفة هنا.</p>
        </div>
      `
          : `
        <div class="marks-list">
          ${allMarks
            .map((m) => {
              const isAudio = m.kind === "audio_moment";
              const tone = isAudio ? "tone-audio" : `tone-${m.color || "amber"}`;
              const iconName = isAudio ? "podcast" : m.kind === "highlight" ? "highlighter" : m.icon || "bookmark";
              const whereLabel = isAudio
                ? `الدقيقة ${formatAudioStamp(m.timestampSec)}`
                : `صفحة ${m.page || 1}${m.chapterTitle ? ` • ${m.chapterTitle}` : ""}`;

              return `
                <article class="mark-archive-card ${tone}">
                  <div class="mark-archive-head">
                    <span class="mark-archive-source">
                      <i data-lucide="${iconName}"></i>
                      <span class="dir-auto">${ctx.escapeHtml(m.bookTitle || m.episodeTitle || "إشارة محفوظة")}</span>
                    </span>
                    <small style="color:var(--text-muted);font-size:0.75rem;">${ctx.escapeHtml(formatArabicDate(m.createdAtMs))}</small>
                  </div>

                  ${m.text ? `<div class="mark-archive-quote dir-auto">«${ctx.escapeHtml(m.text)}»</div>` : ""}
                  ${m.note ? `<p class="mark-archive-note dir-auto">${ctx.escapeHtml(m.note)}</p>` : ""}

                  <div class="mark-archive-footer">
                    <span class="stat-pill neutral" style="font-size:0.74rem;">${ctx.escapeHtml(whereLabel)}</span>
                    <div style="display:inline-flex;gap:6px;">
                      <button type="button" class="btn btn-sm btn-soft" data-mark-open="${ctx.escapeHtml(m.id)}">
                        <i data-lucide="arrow-up-left"></i>
                        <span>${isAudio ? "استمع للحظة" : "افتح الموضع"}</span>
                      </button>
                      ${
                        // نسخ نص كتب الجسر ممنوع؛ يبقى للكتب المحلية ولحظات الصوت
                        m.text && (m.isLocal || String(m.bookId).startsWith("local_") || m.kind === "audio_moment")
                          ? `<button type="button" class="icon-btn" data-mark-copy="${ctx.escapeHtml(m.id)}" aria-label="نسخ"><i data-lucide="copy"></i></button>`
                          : ""
                      }
                      <button type="button" class="icon-btn" data-mark-delete="${ctx.escapeHtml(m.id)}" aria-label="حذف">
                        <i data-lucide="trash-2"></i>
                      </button>
                    </div>
                  </div>
                </article>
              `;
            })
            .join("")}
        </div>
      `
      }
    </div>
  `;
  ctx.refreshIcons(slot);

  slot.querySelectorAll("[data-mf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("light");
      libState.marksFilter = btn.getAttribute("data-mf");
      renderMarksTab(slot, cloudById, localById, ctx, refreshView);
    });
  });

  slot.querySelectorAll("[data-mark-open]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-mark-open");
      const m = allMarks.find((x) => x.id === id);
      if (!m) return;

      if (m.kind === "audio_moment" && m.episodeId) {
        ctx.navigate(`episode/${encodeURIComponent(m.episodeId)}?t=${Math.floor(m.timestampSec || 0)}`);
        return;
      }

      if (m.isLocal || String(m.bookId).startsWith("local_")) {
        const lb = localById.get(m.bookId) || (await LocalVault.getLocalBook(m.bookId).catch(() => null));
        if (!lb) {
          ctx.showToast("لم يعد هذا الكتاب المحلي موجوداً على هذا الجهاز.", "warning");
          return;
        }
        ctx.openReader({ source: "local", localBook: lb, startPage: m.page || 1 });
        return;
      }

      const cb = cloudById.get(m.bookId) || Store.books.find((b) => b.id === m.bookId);
      if (!cb) {
        ctx.showToast("تعذر فتح هذا الكتاب حالياً.", "warning");
        return;
      }
      ctx.openReader({
        source: "cloud",
        book: cb,
        startPage: m.page || 1,
        previewOnly: !canReadBookFull(cb)
      });
    });
  });

  slot.querySelectorAll("[data-mark-copy]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const m = allMarks.find((x) => x.id === btn.getAttribute("data-mark-copy"));
      if (!m?.text) return;
      if (!(m.isLocal || String(m.bookId).startsWith("local_") || m.kind === "audio_moment")) {
        ctx.showToast("نسخ نص كتب المنصة غير متاح حمايةً لحقوق النشر.", "warning");
        return;
      }
      const copyBody = m.bookTitle ? `«${m.text}»\n— ${m.bookTitle}` : m.text;
      try {
        if (!navigator.clipboard?.writeText) throw new Error("unavailable");
        await navigator.clipboard.writeText(copyBody);
        ctx.showToast("تم نسخ النص.", "success", 1800);
      } catch (_) {
        ctx.showToast("تعذر نسخ النص تلقائياً.", "warning", 2600);
      }
    });
  });

  slot.querySelectorAll("[data-mark-delete]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ok = await ctx.confirmAction({
        title: "حذف الإشارة",
        message: "هل أنت متأكد من حذف هذه الإشارة نهائياً؟",
        confirmLabel: "نعم، احذف",
        cancelLabel: "إلغاء",
        danger: true,
        icon: "trash-2"
      });
      if (!ok) return;
      await deleteBookmarkOrHighlight(btn.getAttribute("data-mark-delete"));
      ctx.showToast("تم حذف الإشارة.", "default");
      refreshView();
    });
  });
}

/* ============================================================================
 * 5. صفحة استوديو الكتاب المحلي المستقلة (#local-book/:id)
 *    تعديل الغلاف، العنوان، المؤلف، التصنيف، السلسلة، الرفوف، والمشاركة بالبيانات المحدّثة
 * ========================================================================== */

export async function renderLocalBookDetail(container, ctx, localBookId) {
  const lb = await LocalVault.getLocalBook(localBookId).catch(() => null);

  if (!lb) {
    ctx.setContextualDock([
      { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => ctx.goBack("library") }
    ]);
    container.innerHTML = `
      <div class="empty-state-card glass-surface">
        <div class="empty-state-icon"><i data-lucide="file-x"></i></div>
        <h2 class="empty-state-title">الملف المحلي غير موجود</h2>
        <p class="empty-state-desc">ربما تم حذف هذا الملف أو أنه محفوظ على ملف شخصي آخر.</p>
        <button type="button" class="btn btn-primary" id="btn-local-missing-back">العودة إلى مساحتي</button>
      </div>
    `;
    ctx.refreshIcons(container);
    container.querySelector("#btn-local-missing-back")?.addEventListener("click", () => ctx.navigate("my-space?tab=local"));
    return;
  }

  let workingCover = lb.coverDataUrl || "";
  const isFav = Store.favorites.includes(lb.id);
  const isLater = Store.readLater.includes(lb.id);
  const pct = Math.min(100, Math.round(Number(lb.progressPercent || 0)));

  const shareWithUpdatedMeta = async () => {
    const latest = (await LocalVault.getLocalBook(lb.id).catch(() => null)) || lb;
    if (!latest.fileBlob) {
      ctx.showToast("ملف الكتاب غير متوفر للمشاركة.", "danger");
      return;
    }

    const ext = `.${String(latest.format || "pdf").toLowerCase()}`;
    const shareAuthor = latest.authorName && latest.authorName !== "ملف مستورد من الجهاز" ? latest.authorName : "";
    const baseName = shareAuthor
      ? `${sanitizeDownloadName(latest.title)}_-_${sanitizeDownloadName(shareAuthor)}`
      : sanitizeDownloadName(latest.title);
    const updatedFileName = `${baseName}${ext}`;

    const mimeMap = {
      pdf: "application/pdf",
      epub: "application/epub+zip",
      txt: "text/plain; charset=utf-8"
    };
    const fileToShare = new File([latest.fileBlob], updatedFileName, {
      type: latest.fileBlob.type || mimeMap[latest.format] || "application/octet-stream"
    });

    const summaryLines = [
      `الكتاب: ${latest.title}`,
      latest.authorName ? `المؤلف: ${latest.authorName}` : "",
      latest.category ? `التصنيف: ${latest.category}` : "",
      latest.series ? `السلسلة: ${latest.series}` : ""
    ].filter(Boolean);

    try {
      const res = await shareContent(
        { ...latest, origin: "local_device", type: "book" },
        { file: fileToShare, fileName: updatedFileName, title: latest.title, text: summaryLines.join("\n") }
      );
      if (res?.method === "download") {
        ctx.showToast("تم تجهيز وتصدير الملف بالبيانات المحدّثة.", "success");
      }
    } catch (_) {
      ctx.showToast("تعذرت مشاركة الملف حالياً.", "danger");
    }
  };

  const handleDeleteLocalBook = async () => {
    const ok = await ctx.confirmAction({
      title: "حذف الكتاب المحلي",
      message: `هل أنت متأكد من حذف «${lb.title}» (${formatBytes(lb.sizeBytes)}) نهائياً من مكتبتك المحلية؟`,
      confirmLabel: "نعم، احذف نهائياً",
      cancelLabel: "إلغاء",
      danger: true,
      icon: "trash-2"
    });
    if (!ok) return;

    await LocalVault.deleteLocalBook(lb.id);
    if (lb.nativeLocalFileName) await NativeAndroidBridge.deleteLocalImportedFile(lb.nativeLocalFileName).catch(() => {});
    if (Store.favorites.includes(lb.id)) await toggleFavoriteBook(lb.id).catch(() => {});
    if (Store.readLater.includes(lb.id)) await toggleReadLaterBook(lb.id).catch(() => {});
    for (const s of Store.shelves) {
      if (s.bookIds.includes(lb.id)) {
        await toggleBookInShelf(s.id, lb.id).catch(() => {});
      }
    }

    ctx.showToast("تم حذف الكتاب من مكتبتك المحلية.", "default");
    ctx.navigate("my-space?tab=local", { replace: true });
  };


  const openEditMetaSheet = () => {
    const slot = ctx.openSheet({
      title: "بيانات الكتاب في مكتبتك",
      icon: "pencil",
      bodyHtml: `
        ${workingCover ? `<div style="display:flex;justify-content:flex-end;"><button type="button" class="btn btn-sm btn-ghost" id="btn-clear-local-cover">إزالة الغلاف</button></div>` : ""}
        <form id="form-local-meta" class="studio-form-grid">
          <div class="field-group full-span">
            <label class="field-label" for="lm-title">عنوان الكتاب</label>
            <input type="text" id="lm-title" class="field-input" value="${ctx.escapeHtml(lb.title || "")}" required />
          </div>

          <div class="field-group">
            <label class="field-label" for="lm-author">اسم المؤلف</label>
            <input type="text" id="lm-author" class="field-input" placeholder="مثال: أسامة المسلم" value="${ctx.escapeHtml(lb.authorName || "")}" />
          </div>

          <div class="field-group">
            <label class="field-label" for="lm-category">التصنيف</label>
            <input type="text" id="lm-category" class="field-input" placeholder="مثال: رواية، فانتازيا، تاريخ..." value="${ctx.escapeHtml(lb.category || "")}" />
          </div>

          <div class="field-group full-span">
            <label class="field-label" for="lm-series">السلسلة أو المجموعة (اختياري)</label>
            <input type="text" id="lm-series" class="field-input" placeholder="مثال: ثلاثية بساتين عربستان" value="${ctx.escapeHtml(lb.series || "")}" />
          </div>

          <div class="field-group full-span">
            <label class="field-label" for="lm-notes">نبذة أو ملاحظاتك الخاصة</label>
            <textarea id="lm-notes" class="field-textarea" style="min-height:80px;" placeholder="أضف ملخصاً أو ملاحظة خاصة بك حول هذا الكتاب...">${ctx.escapeHtml(lb.notes || "")}</textarea>
          </div>

          <div class="full-span" style="display:grid;grid-template-columns:1fr 1.5fr;gap:10px;">
            <button type="submit" class="btn btn-primary" style="white-space:nowrap;padding-inline:6px;font-size:.86rem;" id="btn-save-local-meta">
              <i data-lucide="save"></i>
              <span>حفظ التعديلات</span>
            </button>
            <button type="button" class="btn btn-soft" style="white-space:nowrap;padding-inline:6px;font-size:.86rem;" id="btn-share-updated-file">
              <i data-lucide="share-2"></i>
              <span>مشاركة بالبيانات المحدّثة</span>
            </button>
          </div>
        </form>
      `
    });
    if (!slot) return;
    ctx.refreshIcons?.(slot);
    slot.querySelector("#btn-clear-local-cover")?.addEventListener("click", async () => {
      const ok = await ctx.confirmAction({
        title: "إزالة الغلاف",
        message: "هل تريد إزالة صورة الغلاف المخصصة لهذا الكتاب؟",
        confirmLabel: "إزالة الغلاف",
        cancelLabel: "إلغاء",
        danger: true,
        icon: "image-off"
      });
      if (!ok) return;
      workingCover = "";
      await LocalVault.updateLocalBookMeta(lb.id, { coverDataUrl: "" });
      ctx.showToast("تمت إزالة الغلاف.", "default");
      ctx.closeSheet();
      renderLocalBookDetail(container, ctx, localBookId);
    });
    slot.querySelector("#form-local-meta")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = slot.querySelector("#lm-title").value.trim();
      if (!title) {
        ctx.showToast("يرجى كتابة عنوان الكتاب.", "warning");
        return;
      }
      await LocalVault.updateLocalBookMeta(lb.id, {
        title,
        authorName: slot.querySelector("#lm-author").value.trim(),
        category: slot.querySelector("#lm-category").value.trim(),
        series: slot.querySelector("#lm-series").value.trim(),
        notes: slot.querySelector("#lm-notes").value.trim(),
        coverDataUrl: workingCover
      });
      haptic("success");
      ctx.showToast("تم حفظ بيانات الكتاب المحدّثة بنجاح.", "success");
      ctx.closeSheet();
      renderLocalBookDetail(container, ctx, localBookId);
    });
    slot.querySelector("#btn-share-updated-file")?.addEventListener("click", async () => {
      const title = slot.querySelector("#lm-title").value.trim();
      if (title) {
        await LocalVault.updateLocalBookMeta(lb.id, {
          title,
          authorName: slot.querySelector("#lm-author").value.trim(),
          category: slot.querySelector("#lm-category").value.trim(),
          series: slot.querySelector("#lm-series").value.trim(),
          notes: slot.querySelector("#lm-notes").value.trim(),
          coverDataUrl: workingCover
        });
      }
      ctx.closeSheet();
      await shareWithUpdatedMeta();
      renderLocalBookDetail(container, ctx, localBookId);
    });
  };

  ctx.setContextualDock([
    { id: "back", icon: "arrow-right", label: "رجوع", onClick: () => ctx.goBack("library") },
    {
      id: "read",
      icon: "book-open",
      label: pct > 0 && pct < 100 ? `أكمل (${pct}%)` : "اقرأ الآن",
      showLabel: true,
      tone: "primary",
      onClick: async () => {
        const latest = (await LocalVault.getLocalBook(lb.id).catch(() => null)) || lb;
        ctx.openReader({ source: "local", localBook: latest });
      }
    },
    { id: "share", icon: "share-2", label: "مشاركة", onClick: shareWithUpdatedMeta },
    { id: "del", icon: "trash-2", label: "حذف", onClick: handleDeleteLocalBook }
  ]);

  container.innerHTML = `
    <div class="page-stack">
      <section class="local-studio-hero">
        <div class="local-studio-cover-wrap" id="local-studio-cover-box">
          ${
            workingCover
              ? `<img id="local-studio-cover-img" src="${ctx.escapeHtml(workingCover)}" alt="${ctx.escapeHtml(lb.title)}" decoding="async" />`
              : `<div id="local-studio-cover-fallback" class="quick-peek-fallback" style="height:100%;">${ctx.escapeHtml(lb.title)}</div>`
          }
          <button type="button" class="local-cover-change-btn" id="btn-change-local-cover">
            <i data-lucide="image-plus"></i>
            <span>تغيير الغلاف</span>
          </button>
          <input type="file" id="input-local-cover-file" accept="image/*" class="hidden" />
        </div>

        <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:10px;width:100%;">
          <div style="display:flex;flex-wrap:wrap;gap:6px;justify-content:center;">
            <span class="stat-pill">${ctx.escapeHtml((lb.format || "PDF").toUpperCase())}</span>
            <span class="stat-pill neutral">${formatBytes(lb.sizeBytes)}</span>
            ${lb.totalPages > 0 ? `<span class="stat-pill neutral">${lb.totalPages} صفحة</span>` : ""}
            ${pct > 0 ? `<span class="stat-pill">التقدم: ${pct}%</span>` : ""}
          </div>

          <h1 class="dir-auto" style="font-size:1.28rem;">${ctx.escapeHtml(lb.title || cleanFileTitle(lb.fileName))}</h1>
          ${lb.authorName ? `<span style="font-size:0.9rem;color:var(--text-secondary);">${ctx.escapeHtml(lb.authorName)}</span>` : ""}

          <div style="display:flex;flex-direction:column;gap:8px;margin-top:4px;width:100%;">
            <button type="button" class="btn btn-primary btn-block" id="btn-studio-read-now">
              <i data-lucide="book-open"></i>
              <span>${pct > 0 && pct < 100 ? `أكمل القراءة (${pct}%)` : "فتح في القارئ"}</span>
            </button>
            <button type="button" class="btn ${isBookFinished(lb.id) ? "btn-soft" : "btn-ghost"} btn-block" id="btn-studio-finished" ${isBookFinished(lb.id) ? "disabled" : ""}>
              <i data-lucide="book-open-check"></i>
              <span>${isBookFinished(lb.id) ? "تم إتمام قراءة هذا الكتاب" : "أتممت القراءة"}</span>
            </button>
            <div style="display:flex;gap:8px;justify-content:center;">
              <button type="button" class="icon-btn ${isFav ? "active" : ""}" id="btn-studio-fav" aria-label="المفضلة">
                <i data-lucide="heart"></i>
              </button>
              <button type="button" class="icon-btn ${isLater ? "active" : ""}" id="btn-studio-later" aria-label="القراءة لاحقاً">
                <i data-lucide="bookmark"></i>
              </button>
              <button type="button" class="icon-btn ${getBookReminder(lb.id) ? "active" : ""}" id="btn-studio-reminder" aria-label="ذكّرني بقراءة هذا الكتاب" aria-pressed="${Boolean(getBookReminder(lb.id))}">
                <i data-lucide="bell-ring"></i>
              </button>
              <button type="button" class="icon-btn" id="btn-studio-edit-meta" aria-label="تعديل بيانات الكتاب" title="تعديل بيانات الكتاب">
                <i data-lucide="pencil"></i>
              </button>
              <button type="button" class="icon-btn" id="btn-studio-share" aria-label="مشاركة بالبيانات المحدثة" title="مشاركة بالبيانات المحدثة">
                <i data-lucide="share-2"></i>
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- تنظيم الكتاب في الرفوف والقوائم الخاصة -->
      <section class="glass-card" style="padding:18px;display:flex;flex-direction:column;gap:12px;">
        <div class="section-head sfq-section-head sfq-section-head--flush" data-sfq-pilot="section-head-flush-library">
          <div class="section-title-group sfq-section-head__group">
            <i data-lucide="folder" class="section-title-icon sfq-section-head__icon"></i>
            <h2 class="section-title sfq-section-head__title">الرفوف والقوائم</h2>
          </div>
          <button type="button" class="btn btn-sm btn-ghost" id="btn-studio-new-shelf">
            <i data-lucide="plus"></i>
            <span>رف جديد</span>
          </button>
        </div>

        ${
          Store.shelves.length === 0
            ? `<p style="font-size:0.85rem;color:var(--text-muted);">أنشئ رفاً جديداً لترتيب هذا الكتاب ضمن قوائمك الخاصة.</p>`
            : `
          <div class="chips-scroll" style="padding:0;flex-wrap:wrap;">
            ${Store.shelves
              .map((s) => {
                const inside = s.bookIds.includes(lb.id);
                return `
                  <button type="button" class="filter-chip chip-compact ${inside ? "active" : ""}" data-studio-shelf="${ctx.escapeHtml(s.id)}">
                    <i data-lucide="${inside ? "check-circle-2" : "folder"}"></i>
                    <span>${ctx.escapeHtml(s.name)}</span>
                  </button>
                `;
              })
              .join("")}
          </div>
        `
        }
      </section>

      <section style="display:flex;justify-content:center;">
        <button type="button" class="btn btn-danger-soft btn-block" id="btn-studio-delete-book">
          <i data-lucide="trash-2"></i>
          <span>حذف هذا الكتاب من الجهاز</span>
        </button>
      </section>
    </div>
  `;

  ctx.refreshIcons(container);

  const coverInput = container.querySelector("#input-local-cover-file");
  container.querySelector("#btn-change-local-cover")?.addEventListener("click", () => coverInput?.click());

  coverInput?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      workingCover = await resizeImageBlobToDataUrl(file, 420, 0.86);
      await LocalVault.updateLocalBookMeta(lb.id, { coverDataUrl: workingCover });
      haptic("success");
      ctx.showToast("تم تحديث غلاف الكتاب بنجاح.", "success");
      renderLocalBookDetail(container, ctx, localBookId);
    } catch (_) {
      ctx.showToast("تعذرت معالجة صورة الغلاف المختارة.", "danger");
    }
  });



  container.querySelector("#btn-studio-read-now")?.addEventListener("click", async () => {
    const latest = (await LocalVault.getLocalBook(lb.id).catch(() => null)) || lb;
    ctx.openReader({ source: "local", localBook: latest });
  });

  container.querySelector("#btn-studio-finished")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const ok = await ctx.confirmAction({
      title: "أتممت القراءة",
      message: `هل أنت متأكد أنك أتممت قراءة هذا الكتاب «${lb.title || cleanFileTitle(lb.fileName)}»؟\nسيُحفظ سحابياً في بياناتك وإحصائياتك ضمن الكتب التي قرأتها، ولن يُحذف الكتاب من مكتبتك المحلية.`,
      confirmLabel: "نعم، أتممت القراءة",
      cancelLabel: "إلغاء",
      danger: false,
      icon: "book-open-check"
    });
    if (!ok) return;
    btn.disabled = true;
    try {
      await markBookFinished({ bookId: lb.id, title: lb.title || cleanFileTitle(lb.fileName), authorName: lb.authorName || "", isLocal: true });
    } catch (err) {
      btn.disabled = false;
      ctx.showToast(err?.message || "تعذر حفظ إتمام القراءة حالياً.", "danger");
      return;
    }
    btn.innerHTML = `<i data-lucide="book-open-check"></i><span>تم إتمام قراءة هذا الكتاب</span>`;
    ctx.refreshIcons(btn);
    ctx.showToast("حُفظ سحابياً في إحصائياتك ضمن الكتب التي أتممت قراءتها.", "success");
  });

  container.querySelector("#btn-studio-fav")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    haptic("light");
    const added = await toggleFavoriteBook(lb.id);
    btn.classList.toggle("active", added);
    ctx.showToast(added ? "أُضيف إلى المفضلة." : "أُزيل من المفضلة.", "success", 1800);
  });

  container.querySelector("#btn-studio-later")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    haptic("light");
    const added = await toggleReadLaterBook(lb.id);
    btn.classList.toggle("active", added);
    ctx.showToast(added ? "أُضيف إلى القراءة لاحقاً." : "أُزيل من القراءة لاحقاً.", "success", 1800);
  });

    container.querySelector("#btn-studio-reminder")?.addEventListener("click", (e) => {
    const btn = e.currentTarget;
    openBookReminderSheet({ id: lb.id, title: lb.title || cleanFileTitle(lb.fileName), origin: "local_device" }, ctx, (entry) => {
      btn.classList.toggle("active", Boolean(entry));
      btn.setAttribute("aria-pressed", String(Boolean(entry)));
    });
  });
container.querySelector("#btn-studio-edit-meta")?.addEventListener("click", openEditMetaSheet);
  container.querySelector("#btn-studio-share")?.addEventListener("click", shareWithUpdatedMeta);
  container.querySelector("#btn-studio-delete-book")?.addEventListener("click", handleDeleteLocalBook);

  container.querySelector("#btn-studio-new-shelf")?.addEventListener("click", () => {
    openCreateOrRenameShelfSheet(ctx, () => renderLocalBookDetail(container, ctx, localBookId));
  });

  container.querySelectorAll("[data-studio-shelf]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      haptic("light");
      const sid = btn.getAttribute("data-studio-shelf");
      const added = await toggleBookInShelf(sid, lb.id);
      ctx.showToast(added ? "أُضيف الكتاب للرف." : "أُزيل الكتاب من الرف.", "success", 1800);
      renderLocalBookDetail(container, ctx, localBookId);
    });
  });
}

export const LibraryEngine = {
  renderLibrary,
  renderMySpace,
  renderLocalBookDetail
};
