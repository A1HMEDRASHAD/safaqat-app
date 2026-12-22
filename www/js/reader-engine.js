/* ============================================================================
 * منصة «ص» — محرك القارئ الاحترافي الموحّد (سحابي + محلي)
 * PDF (CMaps + Virtual Scrolling + قص الهوامش وملء الشاشة + التكبير المرن)
 * EPUB (OPF Spine) • TXT • نظام الطبقتين النظيف + مازج الأصوات المتعددة
 * ========================================================================== */

import { AppEventBus, APP_EVENTS } from "./core/event-bus.js";
import { normalizeContentItem } from "./core/content-model.js";
import { ReaderErgonomics } from "./modules/reader-ergonomics.js";
import {
  BridgeClient,
  extractBookStorageKey
} from "./firebase-config.js";
import { connectionProfile, readerRangeChunkSize, withRetry, ByteChunkCache } from "./net-perf.js";

/* كاش قطع بث الكتب في الجلسة: الرجوع لصفحة أو إعادة الفتح لا يعيد الجلب */
const readerChunkCache = new ByteChunkCache(8 * 1024 * 1024);
import {
  Store,
  canReadBookFull,
  getBookCoverUrl,
  LocalVault,
  updatePreferences,
  saveCloudReadingProgress,
  recordActivityMinutes,
  addBookmarkOrHighlight,
  deleteBookmarkOrHighlight,
  incrementBookCounter,
  refreshBookFromCloud,
  revalidateOfflineBookEntitlement
} from "./core-sync.js";
import {
  haptic,
  BackButton,
  ScreenControl
} from "./native-bridge.js";
import {
  ReaderAudio,
  ReadingPomodoro,
  AMBIENT_PRESETS
} from "./reader-audio.js";
import {
  HIGHLIGHT_COLORS,
  BOOKMARK_ICONS,
  cleanArabicPresentationText,
  searchBookPages,
  buildSpoilerFreeRadar,
  lookupArabicWord,
  QUOTE_CARD_THEMES,
  renderQuoteCardToBlob,
  shareOrDownloadQuoteCard,
  FocusLensController,
  HandsFreeController,
  formatRemainingReadingTime,
  buildWelcomeBackData
} from "./reader-tools.js";

ReaderErgonomics.init({
  turnPage: (delta) => { if (session.isOpen) setCurrentPage(session.currentPage + delta, { scrollToPage: true }); },
  getKeepAwake: () => Store.prefs.readerKeepAwake !== false,
  haptic: (style) => haptic(style)
});
const PDFJS_VERSION = "4.4.168";
const PDFJS_BASE = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}`;
const JSZIP_ESM_URL = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm";

let pdfjsLibCache = null;
let jsZipCache = null;

function withTimeout(promise, ms, label) {
  return Promise.race([promise, new Promise((_, reject) => setTimeout(() => {
    const e = new Error(label || "انتهت مهلة فتح الكتاب، تحقق من الإنترنت وحاول مجدداً.");
    e.code = "reader_timeout";
    reject(e);
  }, ms))]);
}

async function loadPdfJs() {
  if (pdfjsLibCache) return pdfjsLibCache;
  let mod;
  try {
    mod = await withTimeout(import(`${PDFJS_BASE}/build/pdf.min.mjs`), 15000, "تعذر تحميل محرك القراءة، تحقق من الإنترنت وحاول مجدداً.");
    mod.GlobalWorkerOptions.workerSrc = `${PDFJS_BASE}/build/pdf.worker.min.mjs`;
  } catch (_) {
    const alt = `https://unpkg.com/pdfjs-dist@${PDFJS_VERSION}`;
    mod = await withTimeout(import(`${alt}/build/pdf.min.mjs`), 15000, "تعذر تحميل محرك القراءة، تحقق من الإنترنت وحاول مجدداً.");
    mod.GlobalWorkerOptions.workerSrc = `${alt}/build/pdf.worker.min.mjs`;
  }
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
 * 1. الحالة التشغيلية لجلسة القارئ النشطة
 * ========================================================================== */

const session = {
  isOpen: false,
  ctx: null,
  rootEl: null,
  source: "cloud", // cloud | local
  book: null,
  localBook: null,
  bookId: "",
  title: "",
  authorName: "",
  coverUrl: "",
  format: "pdf", // pdf | epub | txt

  accessMode: "full", // full | preview
  previewPercent: 100,
  totalPages: 0,
  allowedMaxPage: 0,
  currentPage: 1,
  jumpBackPage: null,

  // محركات المحتوى
  pdfDoc: null,
  isScannedPdf: false,
  fullBleed: false,
  cropMargins: false,
  zoomScale: 1,
  zoomRerenderTimerId: null,
  renderedPdfPages: new Set(),
  renderingPdfPages: new Set(),
  pageObserver: null,
  pageTrackerObserver: null,

  reflowPages: [], // { pageNum, title, html, plainText }
  pagesTextCache: [],
  toc: [], // { title, page }
  epubObjectUrls: [],

  // الواجهة والأدوات
  barsVisible: true,
  activeDrawer: null,
  brightnessDim: 0,
  orientationLock: "unlock",
  focusLens: null,
  handsFree: null,
  selectedText: "",

  // تتبع الإحصائيات والسرعة
  openedAtMs: 0,
  lastPageChangeMs: 0,
  pageDurationsSec: [],
  minutesTickerId: null,
  progressSaveTimerId: null,
  barsAutoHideTimerId: null,
  edgeHudTimerId: null,
  unsubPomodoro: null,
  unsubAudio: null,
  abortController: null,
  openSeq: 0,
  protectedContent: false // كتاب جسر (أونلاين/أوفلاين): لا تحديد ولا نسخ
};

/* ============================================================================
 * 2. ناقل البث الجزئي لـ PDF.js عبر الجسر السحابي (Range Requests + تجديد التوكن)
 * ========================================================================== */

async function openPdfViaBridge({ bookId, key, preview, onProgress }) {
  const pdfjs = await loadPdfJs();
  const profile = connectionProfile();
  const rangeChunk = readerRangeChunkSize(profile.tier);
  const initialProbe = await withRetry(
    () =>
      BridgeClient.fetchProtectedBook({
        bookId,
        key,
        preview,
        range: `bytes=0-${rangeChunk - 1}`,
        signal: session.abortController?.signal
      }),
    { retries: 3, signal: session.abortController?.signal }
  );

  const accessMode = initialProbe.accessMode;
  const previewPercent = initialProbe.previewPercent;

  let totalSize = 0;
  const crMatch = /\/(\d+)$/.exec(initialProbe.contentRange || "");
  if (crMatch) totalSize = Number(crMatch[1]);
  else if (initialProbe.status === 200) totalSize = initialProbe.contentLength;

  const firstChunkBuf = await initialProbe.response.arrayBuffer();
  const firstChunk = new Uint8Array(firstChunkBuf);

  if (initialProbe.status === 200 || (totalSize > 0 && firstChunk.byteLength >= totalSize)) {
    if (onProgress) onProgress(100);
    const loadingTask = pdfjs.getDocument({
      data: firstChunk,
      cMapUrl: `${PDFJS_BASE}/cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${PDFJS_BASE}/standard_fonts/`,
      useSystemFonts: true
    });
    const pdfDoc = await loadingTask.promise;
    return { pdfDoc, accessMode, previewPercent };
  }

  const rangeTransport = new pdfjs.PDFDataRangeTransport(totalSize, firstChunk);
  const cacheKeyBase = `${bookId || key}|${preview ? "p" : "f"}|${totalSize}`;
  rangeTransport.requestDataRange = async (begin, end) => {
    const clampedEnd = Math.min(totalSize - 1, Math.max(begin, end - 1));
    const cacheKey = `${cacheKeyBase}|${begin}-${clampedEnd}`;
    const cached = readerChunkCache.get(cacheKey);
    if (cached) {
      rangeTransport.onDataRange(begin, cached.slice());
      return;
    }
    try {
      // فشل شبكة عابر لا يقتل الكتاب: إعادة محاولة بتراجع أسي قبل الاستسلام
      const buf = await withRetry(
        async () => {
          const res = await BridgeClient.fetchProtectedBook({
            bookId,
            key,
            preview,
            range: `bytes=${begin}-${clampedEnd}`,
            signal: session.abortController?.signal
          });
          return new Uint8Array(await res.response.arrayBuffer());
        },
        { retries: 4, signal: session.abortController?.signal }
      );
      readerChunkCache.set(cacheKey, buf);
      rangeTransport.onDataRange(begin, buf.slice());
    } catch (_) {
      rangeTransport.abort();
    }
  };

  if (onProgress) onProgress(65);
  const loadingTask = pdfjs.getDocument({
    range: rangeTransport,
    rangeChunkSize: rangeChunk,
    cMapUrl: `${PDFJS_BASE}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${PDFJS_BASE}/standard_fonts/`,
    useSystemFonts: true,
    disableAutoFetch: true,
    disableStream: false
  });
  const pdfDoc = await loadingTask.promise;
  if (onProgress) onProgress(100);
  return { pdfDoc, accessMode, previewPercent };
}

async function openPdfFromBytes(bytes) {
  const pdfjs = await loadPdfJs();
  const dataCopy = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const loadingTask = pdfjs.getDocument({
    data: dataCopy,
    cMapUrl: `${PDFJS_BASE}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${PDFJS_BASE}/standard_fonts/`,
    useSystemFonts: true
  });
  return await loadingTask.promise;
}

/* ============================================================================
 * 3. محلل EPUB (بترتيب OPF Spine الصحيح + استخراج الفهرس والصور) ومحلل TXT
 * ========================================================================== */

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

const SAFE_HIGHLIGHT_COLORS = new Set(["amber", "rose", "mint", "sky", "violet", "yellow", "green", "blue", "pink", "crimson", "garnet"]);

function sanitizeChapterHtml(docBody, opfItemPath, zipImageMap) {
  const clone = docBody.cloneNode(true);
  clone
    .querySelectorAll(
      "script, style, link, iframe, object, embed, svg, foreignObject, math, form, input, button, textarea, select, meta, base, audio, video, source, template, noscript"
    )
    .forEach((n) => n.remove());

  clone.querySelectorAll("*").forEach((el) => {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      const val = String(attr.value || "").trim();
      if (name.startsWith("on") || name === "srcdoc" || name === "formaction" || name === "xlink:actuate") {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === "color" || name === "bgcolor" || name === "face" || name === "background") {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === "style") {
        if (/url\s*\(|expression\s*\(|@import|behavior\s*:|-moz-binding/i.test(val)) {
          el.removeAttribute("style");
          continue;
        }
      }
      if (name === "href" || name === "xlink:href" || name === "src") {
        if (/^\s*(javascript|vbscript|file):/i.test(val)) {
          el.removeAttribute(attr.name);
        } else if (name === "href" && el.tagName === "A" && !/^(#|https?:|mailto:)/i.test(val)) {
          el.removeAttribute(attr.name);
        }
      }
    }
    if (el.tagName === "A") {
      el.setAttribute("rel", "noopener noreferrer nofollow");
      el.setAttribute("target", "_blank");
    }
    if (el.style) {
      el.style.letterSpacing = "";
      el.style.fontFamily = "";
      el.style.color = "";
      el.style.backgroundColor = "";
      el.style.position = "";
      el.style.zIndex = "";
    }
  });

  clone.querySelectorAll("img, image").forEach((img) => {
    const rawSrc = img.getAttribute("src") || img.getAttribute("xlink:href") || img.getAttribute("href") || "";
    if (!rawSrc || /^https?:|^data:|^javascript:/i.test(rawSrc)) {
      img.remove();
      return;
    }
    if (/^blob:/i.test(rawSrc)) {
      const allowedBlobs = new Set(zipImageMap.values());
      if (!allowedBlobs.has(rawSrc)) img.remove();
      return;
    }
    const resolved = resolveZipPath(opfItemPath, rawSrc);
    let decoded = resolved;
    try { decoded = decodeURIComponent(resolved); } catch (_) {}
    const blobUrl = zipImageMap.get(resolved) || zipImageMap.get(decoded);
    if (blobUrl) {
      img.setAttribute("src", blobUrl);
    } else {
      img.remove();
    }
  });

  return clone.innerHTML;
}

async function parseEpubBuffer(arrayBuffer) {
  const JSZip = await loadJsZip();
  const zip = await JSZip.loadAsync(arrayBuffer);
  const parser = new DOMParser();

  const containerXmlStr = await zip.file("META-INF/container.xml")?.async("string");
  if (!containerXmlStr) {
    throw new Error("ملف EPUB غير مكتمل البنية (مفقود container.xml).");
  }

  const containerDoc = parser.parseFromString(containerXmlStr, "application/xml");
  const rootfileEl = containerDoc.querySelector("rootfile");
  const opfPath = rootfileEl?.getAttribute("full-path") || "";
  const opfStr = await zip.file(opfPath)?.async("string");
  if (!opfStr) {
    throw new Error("تعذرت قراءة فهرس كتاب EPUB.");
  }

  const opfDoc = parser.parseFromString(opfStr, "application/xml");
  const manifest = new Map();
  let ncxPath = "";
  let navPath = "";

  opfDoc.querySelectorAll("manifest > item").forEach((item) => {
    const id = item.getAttribute("id") || "";
    const href = item.getAttribute("href") || "";
    const mediaType = item.getAttribute("media-type") || "";
    const props = item.getAttribute("properties") || "";
    const fullPath = resolveZipPath(opfPath, href);
    manifest.set(id, { id, href, fullPath, mediaType, props });
    if (props.includes("nav")) navPath = fullPath;
    if (mediaType.includes("dtbncx")) ncxPath = fullPath;
  });

  const zipImageMap = new Map();
  for (const item of manifest.values()) {
    if (item.mediaType.startsWith("image/")) {
      const f = zip.file(item.fullPath) || zip.file(decodeURIComponent(item.fullPath));
      if (f) {
        const blob = await f.async("blob");
        const url = URL.createObjectURL(new Blob([blob], { type: item.mediaType }));
        session.epubObjectUrls.push(url);
        zipImageMap.set(item.fullPath, url);
      }
    }
  }

  const tocHrefMap = new Map();
  if (navPath) {
    const navStr = await zip.file(navPath)?.async("string");
    if (navStr) {
      const navDoc = parser.parseFromString(navStr, "text/html");
      navDoc.querySelectorAll("nav a[href]").forEach((a) => {
        const target = resolveZipPath(navPath, a.getAttribute("href"));
        const label = cleanArabicPresentationText(a.textContent);
        if (target && label && !tocHrefMap.has(target)) {
          tocHrefMap.set(target, label);
        }
      });
    }
  } else if (ncxPath) {
    const ncxStr = await zip.file(ncxPath)?.async("string");
    if (ncxStr) {
      const ncxDoc = parser.parseFromString(ncxStr, "application/xml");
      ncxDoc.querySelectorAll("navPoint").forEach((np) => {
        const label = cleanArabicPresentationText(np.querySelector("navLabel text")?.textContent);
        const src = np.querySelector("content")?.getAttribute("src") || "";
        const target = resolveZipPath(ncxPath, src);
        if (target && label && !tocHrefMap.has(target)) {
          tocHrefMap.set(target, label);
        }
      });
    }
  }

  const spineIds = Array.from(opfDoc.querySelectorAll("spine > itemref"))
    .map((ref) => ref.getAttribute("idref"))
    .filter(Boolean);

  const reflowPages = [];
  const toc = [];

  for (const idref of spineIds) {
    const item = manifest.get(idref);
    if (!item) continue;
    const entry = zip.file(item.fullPath) || zip.file(decodeURIComponent(item.fullPath));
    if (!entry) continue;

    const rawXhtml = await entry.async("string");
    const htmlDoc = parser.parseFromString(rawXhtml, "text/html");
    const body = htmlDoc.body;
    if (!body) continue;

    const plainText = cleanArabicPresentationText(body.textContent || "");
    const hasImg = Boolean(body.querySelector("img, image"));
    if (!plainText && !hasImg) continue;

    const headingEl = body.querySelector("h1, h2, h3");
    const chapterTitle =
      tocHrefMap.get(item.fullPath) ||
      cleanArabicPresentationText(headingEl?.textContent || "") ||
      `القسم ${reflowPages.length + 1}`;

    const cleanHtml = sanitizeChapterHtml(body, item.fullPath, zipImageMap);
    const pageNum = reflowPages.length + 1;

    reflowPages.push({
      pageNum,
      title: chapterTitle,
      html: cleanHtml,
      plainText
    });

    if (tocHrefMap.has(item.fullPath) || headingEl) {
      toc.push({ title: chapterTitle, page: pageNum });
    }
  }

  if (reflowPages.length === 0) {
    throw new Error("لم يتم العثور على صفحات نصية صالحة داخل هذا الكتاب.");
  }

  return { reflowPages, toc };
}

function decodeTextSmart(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const utf8Text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const replacementCount = (utf8Text.match(/\uFFFD/g) || []).length;
  if (replacementCount > 12) {
    try {
      return new TextDecoder("windows-1256").decode(bytes);
    } catch (_) {}
  }
  return utf8Text;
}

function parseTxtBuffer(arrayBuffer, fallbackTitle) {
  const fullText = decodeTextSmart(arrayBuffer).replace(/\r\n/g, "\n");
  const paragraphs = fullText
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const reflowPages = [];
  const toc = [];
  const TARGET_CHARS = 1850;
  let currentParas = [];
  let currentLen = 0;

  const flushPage = () => {
    if (currentParas.length === 0) return;
    const pageNum = reflowPages.length + 1;
    let detectedTitle = "";

    const html = currentParas
      .map((para) => {
        const escaped = para
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/\n/g, "<br />");
        const isHeading =
          para.length <= 70 &&
          /^(الفصل|الباب|الجزء|القسم|المقدمة|الخاتمة|تمهيد|فصل\s+\d+|chapter)/i.test(para);
        if (isHeading && !detectedTitle) {
          detectedTitle = para;
          return `<h2>${escaped}</h2>`;
        }
        return `<p>${escaped}</p>`;
      })
      .join("");

    const plainText = cleanArabicPresentationText(currentParas.join(" "));
    const pageTitle = detectedTitle || `${fallbackTitle || "الكتاب"} — صفحة ${pageNum}`;
    reflowPages.push({ pageNum, title: pageTitle, html, plainText });
    if (detectedTitle) {
      toc.push({ title: detectedTitle, page: pageNum });
    }
    currentParas = [];
    currentLen = 0;
  };

  for (const para of paragraphs) {
    const isChapterStart =
      para.length <= 70 && /^(الفصل|الباب|الجزء|المقدمة|الخاتمة)/i.test(para);
    if ((currentLen >= TARGET_CHARS || (isChapterStart && currentLen > 400)) && currentParas.length > 0) {
      flushPage();
    }
    currentParas.push(para);
    currentLen += para.length;
  }
  flushPage();

  if (reflowPages.length === 0) {
    reflowPages.push({
      pageNum: 1,
      title: fallbackTitle || "نص",
      html: `<p>${fullText.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>`,
      plainText: cleanArabicPresentationText(fullText)
    });
  }

  return { reflowPages, toc };
}

/* ============================================================================
 * 4. استخراج فهرس PDF وقص الهوامش الذكي والعرض الافتراضي التلقائي للصفحات
 * ========================================================================== */

async function extractPdfOutline(pdfDoc) {
  const toc = [];
  try {
    const outline = await pdfDoc.getOutline();
    if (!Array.isArray(outline)) return toc;

    const walk = async (items, depth = 0) => {
      for (const item of items) {
        let pageNum = 0;
        try {
          let dest = item.dest;
          if (typeof dest === "string") dest = await pdfDoc.getDestination(dest);
          if (Array.isArray(dest) && dest[0]) {
            const idx = await pdfDoc.getPageIndex(dest[0]);
            pageNum = idx + 1;
          }
        } catch (_) {}

        if (pageNum > 0 && item.title) {
          toc.push({
            title: `${depth > 0 ? "— " : ""}${cleanArabicPresentationText(item.title)}`,
            page: pageNum
          });
        }
        if (Array.isArray(item.items) && item.items.length > 0 && depth < 2) {
          await walk(item.items, depth + 1);
        }
      }
    };
    await walk(outline, 0);
  } catch (_) {}
  return toc;
}

async function detectIfPdfIsScanned(pdfDoc) {
  const sampleCount = Math.min(3, pdfDoc.numPages);
  let totalChars = 0;
  for (let p = 1; p <= sampleCount; p++) {
    try {
      const page = await pdfDoc.getPage(p);
      const tc = await page.getTextContent();
      const text = tc.items.map((it) => it.str || "").join("").trim();
      totalChars += text.length;
      if (text) session.pagesTextCache[p - 1] = cleanArabicPresentationText(text);
    } catch (_) {}
  }
  return totalChars < 35;
}

function cropCanvasMarginsSmart(sourceCanvas) {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  if (w < 80 || h < 80) return sourceCanvas;

  const ctx = sourceCanvas.getContext("2d", { willReadFrequently: true });
  const imgData = ctx.getImageData(0, 0, w, h).data;
  const step = 4;
  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;
  let foundInk = false;

  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const idx = (y * w + x) * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      const a = imgData[idx + 3];
      if (a > 20 && (r < 242 || g < 242 || b < 242)) {
        foundInk = true;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (!foundInk) return sourceCanvas;

  const padX = Math.round(w * 0.018);
  const padY = Math.round(h * 0.015);
  const sx = Math.max(0, minX - padX);
  const sy = Math.max(0, minY - padY);
  const sw = Math.min(w - sx, maxX - minX + padX * 2);
  const sh = Math.min(h - sy, maxY - minY + padY * 2);

  if (sw > w * 0.95 && sh > h * 0.95) return sourceCanvas;
  if (sw < w * 0.22 || sh < h * 0.18) return sourceCanvas;

  const cropped = document.createElement("canvas");
  cropped.width = sw;
  cropped.height = sh;
  cropped.getContext("2d").drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return cropped;
}

async function renderPdfPageIntoSlot(pageNum, slotEl) {
  if (!session.pdfDoc || !slotEl) return;
  if (session.renderedPdfPages.has(pageNum) || session.renderingPdfPages.has(pageNum)) return;

  session.renderingPdfPages.add(pageNum);
  try {
    const page = await session.pdfDoc.getPage(pageNum);
    const hostWidth = Math.max(
      280,
      slotEl.clientWidth || (session.fullBleed ? window.innerWidth : Math.min(window.innerWidth - 24, 760))
    );
    const baseViewport = page.getViewport({ scale: 1 });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const displayScale = (hostWidth / baseViewport.width) * Math.max(1, session.zoomScale);
    const renderViewport = page.getViewport({ scale: displayScale * dpr });

    const offscreen = document.createElement("canvas");
    offscreen.width = Math.floor(renderViewport.width);
    offscreen.height = Math.floor(renderViewport.height);
    const ctx2d = offscreen.getContext("2d", { alpha: false });
    ctx2d.fillStyle = "#FFFFFF";
    ctx2d.fillRect(0, 0, offscreen.width, offscreen.height);

    await withTimeout(page.render({ canvasContext: ctx2d, viewport: renderViewport }).promise, 20000, "تعذر رسم الصفحة");

    if (!session.isOpen || !slotEl.isConnected) return;

    const shouldCrop = session.cropMargins || session.fullBleed;
    const finalCanvas = shouldCrop ? cropCanvasMarginsSmart(offscreen) : offscreen;
    finalCanvas.className = "reader-pdf-canvas";

    const ratio = finalCanvas.height / finalCanvas.width;
    slotEl.style.minHeight = `${Math.round(hostWidth * ratio)}px`;
    slotEl.innerHTML = "";
    slotEl.appendChild(finalCanvas);

    if (!session.isScannedPdf && !shouldCrop && Math.abs(session.zoomScale - 1) < 0.04) {
      const textContent = await page.getTextContent().catch(() => null);
      if (textContent && textContent.items.length > 0 && slotEl.isConnected) {
        const plain = cleanArabicPresentationText(textContent.items.map((it) => it.str || "").join(" "));
        session.pagesTextCache[pageNum - 1] = plain;

        // كتب الجسر: لا طبقة نص قابلة للتحديد/النسخ إطلاقاً (يبقى البحث
        // داخل الكتاب من ذاكرة الصفحات دون عرض نص قابل للانتقاء).
        if (!session.protectedContent) {
        const textLayer = document.createElement("div");
        textLayer.className = "reader-pdf-text-layer";
        const cssViewport = page.getViewport({ scale: hostWidth / baseViewport.width });

        textContent.items.forEach((item) => {
          if (!item.str) return;
          const tx = pdfjsLibCache.Util.transform(cssViewport.transform, item.transform);
          const fontHeight = Math.hypot(tx[2], tx[3]) || 12;
          const span = document.createElement("span");
          span.textContent = item.str;
          span.style.left = `${tx[4]}px`;
          span.style.top = `${tx[5] - fontHeight}px`;
          span.style.fontSize = `${fontHeight}px`;
          textLayer.appendChild(span);
        });
        slotEl.appendChild(textLayer);
        }
      }
    } else if (!session.pagesTextCache[pageNum - 1]) {
      page
        .getTextContent()
        .then((tc) => {
          session.pagesTextCache[pageNum - 1] = cleanArabicPresentationText(
            tc.items.map((it) => it.str || "").join(" ")
          );
        })
        .catch(() => {});
    }

    const badge = document.createElement("span");
    badge.className = "reader-page-number-badge";
    badge.textContent = String(pageNum);
    slotEl.appendChild(badge);

    session.renderedPdfPages.add(pageNum);
  } catch (_) {
    if (slotEl.isConnected) {
      slotEl.innerHTML = `<div class="reader-page-placeholder"><span>تعذر رسم صفحة ${pageNum}</span><button type="button" class="btn btn-ghost btn-sm" data-retry-page="${pageNum}">إعادة المحاولة</button></div>`;
      slotEl.querySelector("[data-retry-page]")?.addEventListener("click", () => renderPdfPageIntoSlot(pageNum, slotEl));
    }
  } finally {
    session.renderingPdfPages.delete(pageNum);
  }
}

function unloadDistantPdfPages(centerPage) {
  if (!session.pdfDoc || session.renderedPdfPages.size <= 7) return;
  const host = session.rootEl?.querySelector("#reader-pages-host");
  if (!host) return;

  for (const p of Array.from(session.renderedPdfPages)) {
    if (Math.abs(p - centerPage) > 4) {
      const slot = host.querySelector(`[data-page-num="${p}"]`);
      if (slot) {
        slot.innerHTML = `<div class="reader-page-placeholder"><span>صفحة ${p}</span></div>`;
      }
      session.renderedPdfPages.delete(p);
    }
  }
}

/* ============================================================================
 * 5. هيكل القارئ الموحّد (الطبقة الأولى + الطبقة الثانية + التكبير المرن)
 * ========================================================================== */

function getCurrentChapterTitle(pageNum = session.currentPage) {
  if (session.toc.length === 0) {
    if (session.format !== "pdf" && session.reflowPages[pageNum - 1]?.title) {
      return session.reflowPages[pageNum - 1].title;
    }
    return `صفحة ${pageNum} من ${session.totalPages}`;
  }
  let match = session.toc[0];
  for (const item of session.toc) {
    if (item.page <= pageNum) match = item;
    else break;
  }
  return match?.title || `صفحة ${pageNum}`;
}

function getAverageSecondsPerPage() {
  if (session.pageDurationsSec.length === 0) return 72;
  const sum = session.pageDurationsSec.reduce((a, b) => a + b, 0);
  return Math.max(18, Math.min(240, Math.round(sum / session.pageDurationsSec.length)));
}

function applyReaderTypographyVars() {
  const root = session.rootEl;
  if (!root) return;
  const p = Store.prefs;
  const effectiveFontSize =
    session.format === "pdf"
      ? Number(p.readerFontSize || 19)
      : Math.round(Number(p.readerFontSize || 19) * session.zoomScale);

  root.setAttribute("data-theme", ["warm","pure","sepia","amoled"].includes(p.readerTheme) ? p.readerTheme : (document.documentElement.dataset.sfqTheme==="dark"?"amoled":"warm"));
  root.style.setProperty("--reader-font", `"${p.readerFont || "IBM Plex Sans Arabic"}", "IBM Plex Sans Arabic", sans-serif`);
  root.style.setProperty("--reader-font-size", `${effectiveFontSize}px`);
  root.style.setProperty("--reader-line-height", String(Number(p.readerLineHeight || 1.9)));
  root.style.setProperty("--reader-margins", `${Number(p.readerMargins || 22)}px`);

  const vp = root.querySelector("#reader-viewport");
  const host = root.querySelector("#reader-pages-host");
  if (vp) {
    vp.classList.toggle("mode-full-bleed", Boolean(session.fullBleed));
    vp.classList.toggle("is-zoomed", session.zoomScale > 1.02);
  }
  if (host) {
    if (session.format === "pdf" && Math.abs(session.zoomScale - 1) >= 0.02) {
      host.style.width = `${Math.round(session.zoomScale * 100)}%`;
      host.style.maxWidth = "none";
    } else {
      host.style.width = "";
      host.style.maxWidth = "";
    }
  }

  const slim = root.querySelector("#reader-slim-footer");
  slim?.classList.toggle("hidden", p.readerSlimFooter === false);

  syncZoomPillUI();
}

function syncZoomPillUI() {
  const root = session.rootEl;
  if (!root) return;
  const pill = root.querySelector("#reader-zoom-pill");
  const resetBtn = root.querySelector("#btn-zoom-reset");
  if (!pill) return;

  const shouldShow = Boolean(Store.prefs.readerShowZoomControls) || Math.abs(session.zoomScale - 1) >= 0.02;
  pill.classList.toggle("hidden", !shouldShow);
  if (resetBtn) {
    resetBtn.textContent = `${Math.round(session.zoomScale * 100)}%`;
  }
}

function setZoomScale(nextScale, { persist = false } = {}) {
  const clamped = Math.max(0.75, Math.min(2.5, Number(Number(nextScale || 1).toFixed(2))));
  session.zoomScale = clamped;
  applyReaderTypographyVars();

  if (persist) {
    updatePreferences({ readerZoomScale: clamped }).catch(() => {});
  }

  if (session.format === "pdf") {
    clearTimeout(session.zoomRerenderTimerId);
    session.zoomRerenderTimerId = setTimeout(() => {
      if (session.isOpen) renderActiveReadingMode();
    }, 260);
  }
}

function setBarsVisible(visible) {
  session.barsVisible = Boolean(visible);
  session.rootEl?.classList.toggle("bars-hidden", !session.barsVisible);
  ReaderErgonomics.setBarsVisible(session.barsVisible);
  clearTimeout(session.barsAutoHideTimerId);

  if (session.barsVisible && Store.prefs.readerAutoHideBars !== false && !session.activeDrawer) {
    session.barsAutoHideTimerId = setTimeout(() => {
      if (session.isOpen && !session.activeDrawer) {
        session.barsVisible = false;
        session.rootEl?.classList.add("bars-hidden");
        ReaderErgonomics.setBarsVisible(false);
      }
    }, 5200);
  }
}

function updateProgressChrome() {
  const root = session.rootEl;
  if (!root || session.totalPages <= 0) return;

  const p = session.currentPage;
  const total = session.totalPages;
  const pct = Math.min(100, Math.max(1, Math.round((p / total) * 100)));
  try {
    AppEventBus.emit(APP_EVENTS.READING_PROGRESS_UPDATED,
      { id: session.bookId, current: p, total, percent: pct });
  } catch (_) {}
  const chapter = getCurrentChapterTitle(p);
  const eta = formatRemainingReadingTime(total - p, getAverageSecondsPerPage());

  const chEl = root.querySelector("#reader-topbar-chapter");
  if (chEl) chEl.textContent = chapter;

  const scrub = root.querySelector("#reader-scrubber");
  if (scrub && Number(scrub.value) !== p) scrub.value = String(p);

  const metaL = root.querySelector("#reader-scrub-page");
  if (metaL) metaL.textContent = `${p} / ${total}`;

  const metaR = root.querySelector("#reader-scrub-pct");
  if (metaR) metaR.textContent = `${pct}%`;

  const slimLeft = root.querySelector("#reader-slim-left");
  const slimRight = root.querySelector("#reader-slim-right");
  const slimFill = root.querySelector("#reader-slim-progress-fill");
  if (slimLeft) slimLeft.textContent = `${p} / ${total} • ${pct}%`;
  if (slimRight) slimRight.textContent = eta;
  if (slimFill) slimFill.style.width = `${pct}%`;

  ReaderAudio.applyChapterSoundIfBound(session.bookId, chapter);

  const hasBookmark = Store.bookmarksAndHighlights.some(
    (m) => m.bookId === session.bookId && m.kind === "bookmark" && Number(m.page) === p
  );
  root.querySelector("#btn-reader-bookmark")?.classList.toggle("active", hasBookmark);

  scheduleSaveReadingProgress(p, total, pct, chapter);
}

function scheduleSaveReadingProgress(page, totalPages, percent, chapterTitle) {
  clearTimeout(session.progressSaveTimerId);
  session.progressSaveTimerId = setTimeout(async () => {
    if (!session.bookId) return;
    const payload = {
      page,
      totalPages,
      percent,
      chapterTitle,
      bookTitle: session.title,
      updatedAtMs: Date.now()
    };

    if (session.source === "local" && session.localBook) {
      Store.readingProgress[session.bookId] = { ...payload, bookId: session.bookId };
      await LocalVault.updateLocalBookMeta(session.localBook.id, {
        lastPage: page,
        totalPages,
        progressPercent: percent,
        lastChapter: chapterTitle
      }).catch(() => {});
    } else {
      await saveCloudReadingProgress(session.bookId, payload);
    }

    if (percent >= 99 && !session.markedCompleted) {
      session.markedCompleted = true;
      recordActivityMinutes({ completedBook: true }).catch(() => {});
    }
  }, 650);
}

function setCurrentPage(nextPage, { recordJumpBack = false, scrollToPage = false } = {}) {
  const clamped = Math.max(1, Math.min(session.allowedMaxPage || session.totalPages, Math.round(nextPage)));
  if (recordJumpBack && Math.abs(clamped - session.currentPage) >= 2) {
    session.jumpBackPage = session.currentPage;
    renderJumpBackPill();
  }

  const now = Date.now();
  if (clamped !== session.currentPage && session.lastPageChangeMs > 0) {
    const deltaSec = Math.round((now - session.lastPageChangeMs) / 1000);
    if (deltaSec >= 8 && deltaSec <= 360) {
      session.pageDurationsSec.push(deltaSec);
      if (session.pageDurationsSec.length > 15) session.pageDurationsSec.shift();
    }
  }
  session.lastPageChangeMs = now;
  session.currentPage = clamped;

  const mode = Store.prefs.readerMode || "vertical";
  if (mode === "horizontal") {
    renderHorizontalCurrentView();
  } else if (scrollToPage) {
    const slot = session.rootEl?.querySelector(`[data-page-num="${clamped}"]`);
    slot?.scrollIntoView({ behavior: "instant", block: "start" });
  }

  if (session.format === "pdf") {
    unloadDistantPdfPages(clamped);
  }
  updateProgressChrome();
}

function renderJumpBackPill() {
  const existing = session.rootEl?.querySelector("#reader-jumpback-pill");
  existing?.remove();
  if (!session.jumpBackPage) return;

  const pill = document.createElement("button");
  pill.type = "button";
  pill.id = "reader-jumpback-pill";
  pill.className = "reader-floating-pill reader-jumpback-pill";
  pill.innerHTML = `<i data-lucide="undo-2"></i><span>العودة لصفحة ${session.jumpBackPage}</span>`;
  session.rootEl.appendChild(pill);
  session.ctx.refreshIcons(pill);

  pill.addEventListener("click", () => {
    const target = session.jumpBackPage;
    session.jumpBackPage = null;
    pill.remove();
    setCurrentPage(target, { recordJumpBack: false, scrollToPage: true });
    haptic("light");
  });
}

function buildPreviewEndGateHtml() {
  return `
    <div class="reader-preview-gate-card">
      <div class="empty-state-icon"><i data-lucide="lock"></i></div>
      <h3 style="font-size:1.12rem;">انتهت المعاينة المجانية (${session.previewPercent}%)</h3>
      <p style="font-size:0.88rem;color:var(--reader-muted);line-height:1.75;">
        لإكمال قراءة «${session.ctx.escapeHtml(session.title)}» بالكامل وفتح جميع إصدارات دار صفقات كتابية، يرجى تفعيل اشتراكك عبر حسابك في الموقع الرسمي.
      </p>
      <div style="display:flex;gap:10px;width:100%;margin-top:4px;">
        <button type="button" class="btn btn-primary btn-block" id="btn-preview-close-reader">
          <i data-lucide="arrow-right"></i>
          <span>العودة لصفحة الكتاب</span>
        </button>
      </div>
    </div>
  `;
}

/* ============================================================================
 * 6. رسم الصفحات (الوضع العمودي الافتراضي بالعرض الافتراضي / الوضع الأفقي / عمودين)
 * ========================================================================== */

function teardownPageObservers() {
  session.pageObserver?.disconnect();
  session.pageTrackerObserver?.disconnect();
  session.pageObserver = null;
  session.pageTrackerObserver = null;
  session.renderedPdfPages.clear();
  session.renderingPdfPages.clear();
}

function applyHighlightsToHtml(html, pageNum) {
  const marks = Store.bookmarksAndHighlights.filter(
    (m) => m.bookId === session.bookId && m.kind === "highlight" && Number(m.page) === pageNum && m.text
  );
  let out = html;
  for (const m of marks) {
    const snippet = m.text.trim();
    if (snippet.length < 3) continue;
    const escaped = snippet.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rawColor = String(m.color || "amber").toLowerCase().trim();
    const safeColor = SAFE_HIGHLIGHT_COLORS.has(rawColor) ? rawColor : "amber";
    const cls = `saad-hl-${safeColor}`;
    try {
      out = out.replace(new RegExp(escaped, "i"), (match) => `<mark class="${cls}">${match}</mark>`);
    } catch (_) {}
  }
  return out;
}

function renderVerticalPages() {
  teardownPageObservers();
  const vp = session.rootEl.querySelector("#reader-viewport");
  const host = session.rootEl.querySelector("#reader-pages-host");
  const horizNav = session.rootEl.querySelector("#reader-horiz-nav");
  if (!vp || !host) return;

  const isDual = Boolean(Store.prefs.readerDualPage) && window.innerWidth >= 820;
  vp.classList.remove("mode-horizontal");
  vp.classList.toggle("mode-dual", isDual);
  horizNav?.classList.add("hidden");
  applyReaderTypographyVars();

  host.innerHTML = "";
  const maxPage = session.allowedMaxPage || session.totalPages;
  const frag = document.createDocumentFragment();

  if (session.format === "pdf") {
    for (let p = 1; p <= maxPage; p++) {
      const slot = document.createElement("div");
      slot.className = "reader-page-slot";
      slot.setAttribute("data-page-num", String(p));
      slot.innerHTML = `<div class="reader-page-placeholder"><span>صفحة ${p}</span></div>`;
      frag.appendChild(slot);
    }
  } else {
    for (let p = 1; p <= maxPage; p++) {
      const item = session.reflowPages[p - 1];
      if (!item) continue;
      const article = document.createElement("article");
      article.className = "reader-reflow-page reader-surface-text";
      article.setAttribute("data-page-num", String(p));
      article.innerHTML = `
        ${p > 1 && item.title ? `<div class="reader-chapter-divider">${session.ctx.escapeHtml(item.title)}</div>` : ""}
        ${applyHighlightsToHtml(item.html, p)}
      `;
      frag.appendChild(article);
    }
  }

  if (session.accessMode === "preview" && maxPage < session.totalPages) {
    const gateWrap = document.createElement("div");
    gateWrap.innerHTML = buildPreviewEndGateHtml();
    frag.appendChild(gateWrap);
  }

  host.appendChild(frag);
  session.ctx.refreshIcons(host);

  host.querySelector("#btn-preview-close-reader")?.addEventListener("click", () => closeReader());

  if (session.format === "pdf") {
    session.pageObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const pNum = Number(entry.target.getAttribute("data-page-num"));
            renderPdfPageIntoSlot(pNum, entry.target);
          }
        });
      },
      { root: vp, rootMargin: "1100px 0px" }
    );

    host.querySelectorAll("[data-page-num]").forEach((slot) => session.pageObserver.observe(slot));
  }

  session.pageTrackerObserver = new IntersectionObserver(
    (entries) => {
      let bestEntry = null;
      for (const entry of entries) {
        if (entry.isIntersecting) {
          if (!bestEntry || entry.intersectionRatio > bestEntry.intersectionRatio) {
            bestEntry = entry;
          }
        }
      }
      if (bestEntry) {
        const pNum = Number(bestEntry.target.getAttribute("data-page-num"));
        if (pNum && pNum !== session.currentPage) {
          session.currentPage = pNum;
          if (session.format === "pdf") unloadDistantPdfPages(pNum);
          updateProgressChrome();
        }
      }
    },
    { root: vp, threshold: [0.25, 0.55] }
  );

  host.querySelectorAll("[data-page-num]").forEach((el) => session.pageTrackerObserver.observe(el));

  requestAnimationFrame(() => {
    const target = host.querySelector(`[data-page-num="${session.currentPage}"]`);
    target?.scrollIntoView({ behavior: "instant", block: "start" });
    if (session.format === "pdf" && target) {
      renderPdfPageIntoSlot(session.currentPage, target);
    }
  });
}

function renderHorizontalCurrentView() {
  teardownPageObservers();
  const vp = session.rootEl.querySelector("#reader-viewport");
  const host = session.rootEl.querySelector("#reader-pages-host");
  const horizNav = session.rootEl.querySelector("#reader-horiz-nav");
  if (!vp || !host) return;

  const isDual = Boolean(Store.prefs.readerDualPage) && window.innerWidth >= 820;
  vp.classList.add("mode-horizontal");
  vp.classList.toggle("mode-dual", isDual);
  horizNav?.classList.remove("hidden");
  applyReaderTypographyVars();

  const maxPage = session.allowedMaxPage || session.totalPages;
  const pagesToShow = [session.currentPage];
  if (isDual && session.currentPage + 1 <= maxPage) {
    pagesToShow.push(session.currentPage + 1);
  }

  host.innerHTML = "";
  for (const p of pagesToShow) {
    if (session.format === "pdf") {
      const slot = document.createElement("div");
      slot.className = "reader-page-slot";
      slot.setAttribute("data-page-num", String(p));
      slot.innerHTML = `<div class="reader-page-placeholder"><span>جاري تجهيز صفحة ${p}...</span></div>`;
      host.appendChild(slot);
      renderPdfPageIntoSlot(p, slot);
    } else {
      const item = session.reflowPages[p - 1];
      if (!item) continue;
      const article = document.createElement("article");
      article.className = "reader-reflow-page reader-surface-text";
      article.setAttribute("data-page-num", String(p));
      article.innerHTML = applyHighlightsToHtml(item.html, p);
      host.appendChild(article);
    }
  }

  if (session.accessMode === "preview" && session.currentPage >= maxPage && maxPage < session.totalPages) {
    const gate = document.createElement("div");
    gate.innerHTML = buildPreviewEndGateHtml();
    host.appendChild(gate);
    session.ctx.refreshIcons(gate);
    gate.querySelector("#btn-preview-close-reader")?.addEventListener("click", () => closeReader());
  }

  vp.scrollTop = 0;
  const label = horizNav?.querySelector("#horiz-page-indicator");
  if (label) label.textContent = `${session.currentPage} / ${session.totalPages}`;
}

function renderActiveReadingMode() {
  const mode = Store.prefs.readerMode || "vertical";
  if (mode === "horizontal") renderHorizontalCurrentView();
  else renderVerticalPages();
  updateProgressChrome();
}

/* ============================================================================
 * 7. إيماءات الحواف (السطوع المستقل وصوت الأجواء)، القرص بإصبعين، والتحديد النصي
 * ========================================================================== */

function showEdgeHud(icon, text) {
  let hud = session.rootEl?.querySelector("#reader-edge-hud");
  if (!hud) {
    hud = document.createElement("div");
    hud.id = "reader-edge-hud";
    hud.className = "reader-edge-hud";
    session.rootEl.appendChild(hud);
  }
  hud.innerHTML = `<i data-lucide="${icon}"></i><span>${session.ctx.escapeHtml(text)}</span>`;
  hud.classList.remove("hidden");
  session.ctx.refreshIcons(hud);
  clearTimeout(session.edgeHudTimerId);
  session.edgeHudTimerId = setTimeout(() => hud.classList.add("hidden"), 950);
}

function getTouchDistance(t1, t2) {
  return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
}

function bindStageGestures(stageEl, vpEl) {
  let startX = 0;
  let startY = 0;
  let edgeMode = null; // brightness | audio
  let moved = false;

  // متغيرات القرص بإصبعين (Pinch-to-Zoom)
  let pinching = false;
  let pinchStartDist = 0;
  let pinchStartScale = 1;

  stageEl.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length === 2) {
        pinching = true;
        edgeMode = null;
        pinchStartDist = getTouchDistance(e.touches[0], e.touches[1]);
        pinchStartScale = session.zoomScale;
        return;
      }
      if (e.touches.length !== 1) return;
      pinching = false;
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      moved = false;

      const edgeZone = 34;
      if (startX <= edgeZone) edgeMode = "brightness";
      else if (startX >= window.innerWidth - edgeZone) edgeMode = "audio";
      else edgeMode = null;
    },
    { passive: true }
  );

  stageEl.addEventListener(
    "touchmove",
    (e) => {
      if (pinching && e.touches.length === 2 && pinchStartDist > 10) {
        e.preventDefault();
        const currentDist = getTouchDistance(e.touches[0], e.touches[1]);
        const ratio = currentDist / pinchStartDist;
        const nextScale = Math.max(0.75, Math.min(2.5, Number((pinchStartScale * ratio).toFixed(2))));
        setZoomScale(nextScale, { persist: false });
        showEdgeHud("zoom-in", `التكبير ${Math.round(nextScale * 100)}%`);
        return;
      }

      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      if (Math.hypot(dx, dy) > 12) moved = true;

      if (edgeMode && Math.abs(dy) > Math.abs(dx) * 1.4 && Math.abs(dy) > 14) {
        const delta = -dy / 280;
        startY = t.clientY;

        if (edgeMode === "brightness") {
          session.brightnessDim = Math.max(0, Math.min(0.72, session.brightnessDim - delta));
          const veil = session.rootEl.querySelector("#reader-brightness-veil");
          if (veil) veil.style.opacity = String(session.brightnessDim.toFixed(2));
          const pct = Math.round((1 - session.brightnessDim / 0.72) * 100);
          showEdgeHud("sun", `الإضاءة ${pct}%`);
        } else if (edgeMode === "audio") {
          if (ReaderAudio.isPlaying) {
            const nextVol = ReaderAudio.setVolume(ReaderAudio.volume + delta);
            showEdgeHud("volume-2", `صوت الأجواء ${Math.round(nextVol * 100)}%`);
          }
        }
      }
    },
    { passive: false }
  );

  stageEl.addEventListener(
    "touchend",
    (e) => {
      if (pinching && e.touches.length < 2) {
        pinching = false;
        moved = true;
        updatePreferences({ readerZoomScale: session.zoomScale }).catch(() => {});
        return;
      }

      if (
        Store.prefs.readerMode === "horizontal" &&
        !edgeMode &&
        session.zoomScale <= 1.03 &&
        e.changedTouches.length === 1
      ) {
        const dx = e.changedTouches[0].clientX - startX;
        const dy = e.changedTouches[0].clientY - startY;
        if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          const step = Boolean(Store.prefs.readerDualPage) && window.innerWidth >= 820 ? 2 : 1;
          if (dx > 0) setCurrentPage(session.currentPage + step);
          else setCurrentPage(session.currentPage - step);
        }
      }
      edgeMode = null;
    },
    { passive: true }
  );

  vpEl.addEventListener("click", (e) => {
    if (moved) return;
    const sel = window.getSelection?.()?.toString().trim();
    if (sel && sel.length > 0) return;
    if (e.target.closest("button, a, input, textarea, .reader-preview-gate-card")) return;

    if (Store.prefs.readerMode === "horizontal" && session.zoomScale <= 1.03) {
      const ratioX = e.clientX / window.innerWidth;
      const step = Boolean(Store.prefs.readerDualPage) && window.innerWidth >= 820 ? 2 : 1;
      if (ratioX < 0.24) {
        setCurrentPage(session.currentPage + step);
        return;
      }
      if (ratioX > 0.76) {
        setCurrentPage(session.currentPage - step);
        return;
      }
    }

    setBarsVisible(!session.barsVisible);
  });

  document.addEventListener("selectionchange", handleTextSelectionChange);
}

function handleTextSelectionChange() {
  if (!session.isOpen) return;
  if (session.protectedContent) {
    session.selectedText = "";
    session.rootEl?.querySelector("#reader-selection-bar")?.classList.add("hidden");
    const sel = window.getSelection?.();
    if (sel && !sel.isCollapsed && session.rootEl?.contains(sel.anchorNode)) sel.removeAllRanges();
    return;
  }
  const bar = session.rootEl?.querySelector("#reader-selection-bar");
  if (!bar) return;

  const sel = window.getSelection?.();
  const txt = cleanArabicPresentationText(sel?.toString() || "");
  if (txt.length >= 2 && session.rootEl.contains(sel.anchorNode)) {
    session.selectedText = txt.slice(0, 600);
    bar.classList.remove("hidden");
  } else {
    session.selectedText = "";
    bar.classList.add("hidden");
  }
}

/* ============================================================================
 * 8. لوحات الطبقة الثانية الزجاجية (المظهر، مازج الأصوات المتعددة، الأدوات،
 *    الفهرس، البحث، العلامات مع التأكيد، رادار الشخصيات، المعجم، والاقتباس)
 * ========================================================================== */

function closeDrawer() {
  const host = session.rootEl?.querySelector("#reader-drawer-host");
  if (host) host.innerHTML = "";
  session.activeDrawer = null;
  BackButton.remove("reader_drawer");
}

function openDrawer(drawerId, { title, icon, bodyHtml }) {
  closeDrawer();
  session.activeDrawer = drawerId;
  haptic("light");

  const host = session.rootEl.querySelector("#reader-drawer-host");
  host.innerHTML = `
    <div class="reader-drawer-backdrop" id="reader-drawer-backdrop">
      <div class="reader-panel" role="dialog" aria-modal="true">
        <div class="reader-panel-head">
          <h3><i data-lucide="${icon}"></i><span>${session.ctx.escapeHtml(title)}</span></h3>
          <button type="button" class="reader-chrome-btn" id="btn-reader-drawer-close" aria-label="إغلاق">
            <i data-lucide="x"></i>
          </button>
        </div>
        <div class="reader-panel-body" id="reader-drawer-body">${bodyHtml}</div>
      </div>
    </div>
  `;

  session.ctx.refreshIcons(host);
  host.querySelector("#btn-reader-drawer-close")?.addEventListener("click", closeDrawer);
  host.querySelector("#reader-drawer-backdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "reader-drawer-backdrop") closeDrawer();
  });

  BackButton.push("reader_drawer", () => {
    closeDrawer();
    return true;
  });

  return host.querySelector("#reader-drawer-body");
}

function openAppearanceDrawer() {
  const p = Store.prefs;
  const isPdf = session.format === "pdf";

  const body = openDrawer("appearance", {
    title: "المظهر والخط والصفحة",
    icon: "palette",
    bodyHtml: `
      <div>
        <div class="field-label" style="margin-bottom:8px;">نمط الإضاءة الورقية</div>
        <div class="theme-swatches-grid">
          <button type="button" class="theme-swatch sw-pure ${p.readerTheme === "pure" ? "active" : ""}" data-rtheme="pure">أبيض صافي</button>
          <button type="button" class="theme-swatch sw-warm ${p.readerTheme === "warm" ? "active" : ""}" data-rtheme="warm">ورق دافئ</button>
          <button type="button" class="theme-swatch sw-sepia ${p.readerTheme === "sepia" ? "active" : ""}" data-rtheme="sepia">سيبيا</button>
          <button type="button" class="theme-swatch sw-amoled ${p.readerTheme === "amoled" ? "active" : ""}" data-rtheme="amoled">ليلي</button>
        </div>
      </div>

      <!-- الميزات الاختيارية لملء الشاشة وقص الهوامش والتكبير المرن -->
      <div class="reader-control-row">
        <div style="min-width:0;">
          <div class="reader-control-label">وضع ملء الشاشة (من الحافة للحافة)</div>
          <small style="font-size:0.74rem;color:var(--reader-muted);">يمد الصفحة على كامل عرض الشاشة لتقريب القراءة</small>
        </div>
        <button type="button" class="saad-switch ${session.fullBleed ? "on" : ""}" id="sw-full-bleed" aria-label="وضع ملء الشاشة"></button>
      </div>

      ${
        isPdf
          ? `
        <div class="reader-control-row">
          <div style="min-width:0;">
            <div class="reader-control-label">قص الهوامش البيضاء تلقائياً</div>
            <small style="font-size:0.74rem;color:var(--reader-muted);">يزيل الفراغات البيضاء المحيطة بصفحات PDF</small>
          </div>
          <button type="button" class="saad-switch ${session.cropMargins ? "on" : ""}" id="sw-crop-margins" aria-label="قص الهوامش"></button>
        </div>
      `
          : ""
      }

      <div class="reader-control-row">
        <span class="reader-control-label">تكبير وتصغير الصفحة</span>
        <div class="reader-stepper">
          <button type="button" data-step-zoom="-0.15" aria-label="تصغير">−</button>
          <strong id="val-reader-zoom">${Math.round(session.zoomScale * 100)}%</strong>
          <button type="button" data-step-zoom="0.15" aria-label="تكبير">+</button>
        </div>
      </div>

      <div class="reader-control-row">
        <span class="reader-control-label">إظهار شريط التكبير العائم على الشاشة</span>
        <button type="button" class="saad-switch ${p.readerShowZoomControls ? "on" : ""}" id="sw-show-zoom-pill" aria-label="إظهار شريط التكبير"></button>
      </div>

      ${
        !isPdf
          ? `
        <div>
          <div class="field-label" style="margin-bottom:8px;">الخط العربي</div>
          <div class="chips-scroll" style="padding:0;">
            ${["IBM Plex Sans Arabic", "Tajawal", "Amiri"]
              .map(
                (font) => `
              <button type="button" class="filter-chip ${p.readerFont === font ? "active" : ""}" data-rfont="${font}" style="font-family:'${font}',sans-serif;">
                <span>${font === "Amiri" ? "أميري (نسخ أدبي)" : font === "Tajawal" ? "تجوال (عصري)" : "آي بي إم عربي"}</span>
              </button>
            `
              )
              .join("")}
          </div>
        </div>

        <div class="reader-control-row">
          <span class="reader-control-label">حجم الخط</span>
          <div class="reader-stepper">
            <button type="button" data-step-font="-1">−</button>
            <strong id="val-font-size">${p.readerFontSize}</strong>
            <button type="button" data-step-font="1">+</button>
          </div>
        </div>

        <div class="reader-control-row">
          <span class="reader-control-label">تباعد الأسطر</span>
          <div class="reader-stepper">
            <button type="button" data-step-lh="-0.15">−</button>
            <strong id="val-line-height">${Number(p.readerLineHeight).toFixed(1)}</strong>
            <button type="button" data-step-lh="0.15">+</button>
          </div>
        </div>

        <div class="reader-control-row">
          <span class="reader-control-label">هوامش الصفحة</span>
          <div class="reader-stepper">
            <button type="button" data-step-margin="-6">−</button>
            <strong id="val-margins">${p.readerMargins}</strong>
            <button type="button" data-step-margin="6">+</button>
          </div>
        </div>
      `
          : ""
      }

      <div class="reader-control-row">
        <span class="reader-control-label">وضع التقليب</span>
        <div style="display:flex;gap:6px;">
          <button type="button" class="filter-chip chip-compact ${p.readerMode !== "horizontal" ? "active" : ""}" data-rmode="vertical">عمودي مستمر</button>
          <button type="button" class="filter-chip chip-compact ${p.readerMode === "horizontal" ? "active" : ""}" data-rmode="horizontal">تقليب أفقي</button>
        </div>
      </div>

      <div class="reader-control-row">
        <span class="reader-control-label">عرض صفحتين (للشاشات العريضة)</span>
        <button type="button" class="saad-switch ${p.readerDualPage ? "on" : ""}" id="sw-dual-page" aria-label="عرض عمودين"></button>
      </div>

      <div class="reader-control-row">
        <span class="reader-control-label">مؤشر القراءة النحيف أسفل الصفحة</span>
        <button type="button" class="saad-switch ${p.readerSlimFooter !== false ? "on" : ""}" id="sw-slim-footer" aria-label="مؤشر نحيف"></button>
      </div>

      <div class="reader-control-row">
        <span class="reader-control-label">إضاءة مستقلة للشاشة</span>
        <input type="range" id="range-brightness" min="0" max="72" value="${Math.round(session.brightnessDim * 100)}" style="width:150px;" />
      </div>
    `
  });

  if (!body) return;

  body.querySelectorAll("[data-rtheme]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      haptic("light");
      await updatePreferences({ readerTheme: btn.getAttribute("data-rtheme") });
      applyReaderTypographyVars();
      openAppearanceDrawer();
    });
  });

  body.querySelector("#sw-full-bleed")?.addEventListener("click", async (e) => {
    session.fullBleed = !session.fullBleed;
    e.currentTarget.classList.toggle("on", session.fullBleed);
    haptic("light");
    await updatePreferences({ readerFullBleed: session.fullBleed });
    applyReaderTypographyVars();
    if (session.format === "pdf") renderActiveReadingMode();
  });

  body.querySelector("#sw-crop-margins")?.addEventListener("click", async (e) => {
    session.cropMargins = !session.cropMargins;
    e.currentTarget.classList.toggle("on", session.cropMargins);
    haptic("light");
    await updatePreferences({ readerCropMargins: session.cropMargins });
    renderActiveReadingMode();
  });

  body.querySelectorAll("[data-step-zoom]").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("light");
      const next = session.zoomScale + Number(btn.getAttribute("data-step-zoom"));
      setZoomScale(next, { persist: true });
      body.querySelector("#val-reader-zoom").textContent = `${Math.round(session.zoomScale * 100)}%`;
    });
  });

  body.querySelector("#sw-show-zoom-pill")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const next = !Store.prefs.readerShowZoomControls;
    btn.classList.toggle("on", next);
    await updatePreferences({ readerShowZoomControls: next });
    syncZoomPillUI();
  });

  body.querySelectorAll("[data-rfont]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      haptic("light");
      await updatePreferences({ readerFont: btn.getAttribute("data-rfont") });
      applyReaderTypographyVars();
      openAppearanceDrawer();
    });
  });

  body.querySelectorAll("[data-step-font]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const next = Math.max(14, Math.min(34, Number(Store.prefs.readerFontSize || 19) + Number(btn.getAttribute("data-step-font"))));
      await updatePreferences({ readerFontSize: next });
      applyReaderTypographyVars();
      body.querySelector("#val-font-size").textContent = String(next);
    });
  });

  body.querySelectorAll("[data-step-lh]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const next = Math.max(1.3, Math.min(2.6, Number(Store.prefs.readerLineHeight || 1.9) + Number(btn.getAttribute("data-step-lh"))));
      await updatePreferences({ readerLineHeight: Number(next.toFixed(2)) });
      applyReaderTypographyVars();
      body.querySelector("#val-line-height").textContent = next.toFixed(1);
    });
  });

  body.querySelectorAll("[data-step-margin]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const next = Math.max(10, Math.min(54, Number(Store.prefs.readerMargins || 22) + Number(btn.getAttribute("data-step-margin"))));
      await updatePreferences({ readerMargins: next });
      applyReaderTypographyVars();
      body.querySelector("#val-margins").textContent = String(next);
    });
  });

  body.querySelectorAll("[data-rmode]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      haptic("light");
      const nextMode = btn.getAttribute("data-rmode");
      await updatePreferences({ readerMode: nextMode });
      renderActiveReadingMode();
      openAppearanceDrawer();
    });
  });

  body.querySelector("#sw-dual-page")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const next = !Store.prefs.readerDualPage;
    btn.classList.toggle("on", next);
    await updatePreferences({ readerDualPage: next });
    renderActiveReadingMode();
  });

  body.querySelector("#sw-slim-footer")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const next = Store.prefs.readerSlimFooter === false;
    btn.classList.toggle("on", next);
    await updatePreferences({ readerSlimFooter: next });
    applyReaderTypographyVars();
  });

  body.querySelector("#range-brightness")?.addEventListener("input", (e) => {
    session.brightnessDim = Number(e.target.value) / 100;
    const veil = session.rootEl.querySelector("#reader-brightness-veil");
    if (veil) veil.style.opacity = String(session.brightnessDim.toFixed(2));
  });
}

function openAudioDrawer() {
  const st = ReaderAudio.getState();
  const curChapter = getCurrentChapterTitle();
  const boundMix = ReaderAudio.getChapterMix(session.bookId, curChapter);

  const body = openDrawer("audio", {
    title: "المسرح الصوتي اللانهائي (مازج الأجواء)",
    icon: "music-2",
    bodyHtml: `
      <p style="font-size:0.82rem;color:var(--reader-muted);line-height:1.6;">
        يمكنك تشغيل ومزج أكثر من جو صوتي في نفس اللحظة والتحكم بدرجة صوت كل طبقة بشكل مستقل.
      </p>

      <div class="sounds-grid">
        ${AMBIENT_PRESETS.map((preset) => {
          const isOn = ReaderAudio.isTrackActive(preset.id);
          const trackVol = Math.round(ReaderAudio.getTrackVolume(preset.id) * 100);
          return `
            <div class="sound-mixer-card ${isOn ? "active" : ""}">
              <button type="button" class="sound-mixer-toggle" data-sound-id="${preset.id}">
                <i data-lucide="${preset.icon}"></i>
                <span>${preset.label}</span>
              </button>
              <input
                type="range"
                class="sound-vol-mini"
                data-track-vol="${preset.id}"
                min="5"
                max="100"
                value="${trackVol}"
                aria-label="درجة صوت ${preset.label}"
              />
            </div>
          `;
        }).join("")}
      </div>

      <input type="file" id="input-custom-ambient-audio" accept="audio/*" class="hidden" />

      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-ghost btn-sm" id="btn-pick-custom-audio">
          <i data-lucide="folder-open"></i>
          <span>${st.customFileName ? `تغيير المقطع: ${session.ctx.escapeHtml(st.customFileName)}` : "اختيار مقطع صوتي من جهازي"}</span>
        </button>
        ${st.activeCount > 0 ? `<span class="stat-pill">${st.activeCount} أصوات نشطة معاً</span>` : ""}
      </div>

      <div class="reader-control-row">
        <span class="reader-control-label">مستوى الصوت العام</span>
        <input type="range" id="range-ambient-vol" min="5" max="100" value="${Math.round(st.volume * 100)}" style="width:165px;" />
      </div>

      <div class="reader-control-row">
        <div style="min-width:0;">
          <div class="reader-control-label">ربط هذا المزيج بالفصل الحالي</div>
          <small style="font-size:0.74rem;color:var(--reader-muted);">${session.ctx.escapeHtml(curChapter)}</small>
        </div>
        <button type="button" class="btn btn-sm ${boundMix.length > 0 ? "btn-soft" : "btn-ghost"}" id="btn-bind-chapter-audio">
          <span>${boundMix.length > 0 ? "إلغاء الربط" : "ربط المزيج"}</span>
        </button>
      </div>

      ${
        st.isPlaying
          ? `
        <button type="button" class="btn btn-danger-soft btn-block" id="btn-stop-ambient">
          <i data-lucide="volume-x"></i>
          <span>إيقاف جميع الأصوات</span>
        </button>
      `
          : ""
      }
    `
  });

  if (!body) return;
  const fileInput = body.querySelector("#input-custom-ambient-audio");

  body.querySelectorAll("[data-sound-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sid = btn.getAttribute("data-sound-id");
      haptic("light");
      if (sid === "custom" && !ReaderAudio.getState().hasCustomTrack) {
        fileInput?.click();
        return;
      }
      ReaderAudio.toggle(sid);
      openAudioDrawer();
    });
  });

  body.querySelectorAll("[data-track-vol]").forEach((slider) => {
    slider.addEventListener("input", (e) => {
      const sid = slider.getAttribute("data-track-vol");
      ReaderAudio.setTrackVolume(sid, Number(e.target.value) / 100);
    });
  });

  body.querySelector("#btn-pick-custom-audio")?.addEventListener("click", () => {
    fileInput?.click();
  });

  fileInput?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    ReaderAudio.setCustomFile(file);
    session.ctx.showToast("تمت إضافة المقطع الصوتي إلى المسرح.", "success");
    openAudioDrawer();
  });

  body.querySelector("#range-ambient-vol")?.addEventListener("input", (e) => {
    ReaderAudio.setVolume(Number(e.target.value) / 100);
  });

  body.querySelector("#btn-bind-chapter-audio")?.addEventListener("click", () => {
    if (boundMix.length > 0) {
      ReaderAudio.bindChapterMix(session.bookId, curChapter, null);
      session.ctx.showToast("تم إلغاء ربط المزيج الصوتي بهذا الفصل.", "default");
    } else if (ReaderAudio.activeSoundIds.length > 0) {
      const currentMix = ReaderAudio.activeSoundIds.map((id) => ({
        id,
        volume: ReaderAudio.getTrackVolume(id)
      }));
      ReaderAudio.bindChapterMix(session.bookId, curChapter, currentMix);
      session.ctx.showToast("سيعمل هذا المزيج الصوتي تلقائياً عند الوصول لهذا الفصل.", "success");
    } else {
      session.ctx.showToast("شغّل صوتاً واحداً على الأقل ثم اربطه بالفصل.", "warning");
      return;
    }
    openAudioDrawer();
  });

  body.querySelector("#btn-stop-ambient")?.addEventListener("click", () => {
    ReaderAudio.fadeAndStop(0.45);
    openAudioDrawer();
  });
}

function openToolsDrawer() {
  const lensOn = Boolean(session.focusLens?.active);
  const handsFreeOn = Boolean(session.handsFree?.active);
  const pomo = ReadingPomodoro.getState();

  const body = openDrawer("tools", {
    title: "أدوات التركيز والقراءة الذكية",
    icon: "sliders-horizontal",
    bodyHtml: `
      <div class="tools-grid">
        <button type="button" class="tool-tile ${lensOn ? "active" : ""}" id="tool-focus-lens">
          <i data-lucide="scan-eye"></i>
          <span>عدسة التركيز</span>
        </button>

        <button type="button" class="tool-tile ${handsFreeOn ? "active" : ""}" id="tool-hands-free">
          <i data-lucide="play-circle"></i>
          <span>قراءة بدون لمس</span>
        </button>

        <button type="button" class="tool-tile" id="tool-radar">
          <i data-lucide="radar"></i>
          <span>رادار الشخصيات</span>
        </button>

        <button type="button" class="tool-tile ${pomo.running ? "active" : ""}" id="tool-pomodoro">
          <i data-lucide="timer"></i>
          <span>${pomo.running ? pomo.formatted : "مؤقت الجلسة"}</span>
        </button>

        <button type="button" class="tool-tile" id="tool-marks">
          <i data-lucide="bookmark-check"></i>
          <span>إشاراتي وتظليلاتي</span>
        </button>

        <button type="button" class="tool-tile ${session.orientationLock !== "unlock" ? "active" : ""}" id="tool-orientation">
          <i data-lucide="smartphone"></i>
          <span>${session.orientationLock === "portrait" ? "مقفل عمودي" : session.orientationLock === "landscape" ? "مقفل أفقي" : "قفل الاتجاه"}</span>
        </button>
      </div>

      ${
        lensOn
          ? `
        <div class="reader-control-row">
          <span class="reader-control-label">ارتفاع نافذة العدسة</span>
          <input type="range" id="range-lens-height" min="80" max="320" value="${session.focusLens.bandHeight}" style="width:160px;" />
        </div>
      `
          : ""
      }

      <div class="reader-control-row">
        <span class="reader-control-label">مؤقت جلسة قراءة (بومودورو)</span>
        <div style="display:flex;gap:6px;">
          <button type="button" class="filter-chip chip-compact" data-pomo-min="15">15 د</button>
          <button type="button" class="filter-chip chip-compact" data-pomo-min="25">25 د</button>
          <button type="button" class="filter-chip chip-compact" data-pomo-min="45">45 د</button>
          ${pomo.running ? `<button type="button" class="filter-chip chip-compact active" id="btn-pomo-stop">إيقاف</button>` : ""}
        </div>
      </div>

      ${ReaderErgonomics.sectionHtml(Store.prefs.readerKeepAwake !== false)}
    `
  });

  if (!body) return;

  body.querySelector("#tool-focus-lens")?.addEventListener("click", () => {
    const active = session.focusLens.toggle();
    session.ctx.refreshIcons(session.rootEl);
    session.ctx.showToast(active ? "تم تفعيل عدسة التركيز." : "تم إيقاف عدسة التركيز.", "default", 1800);
    openToolsDrawer();
  });

  body.querySelector("#range-lens-height")?.addEventListener("input", (e) => {
    session.focusLens.setBandHeight(Number(e.target.value));
  });

  body.querySelector("#tool-hands-free")?.addEventListener("click", () => {
    if (session.handsFree.active) {
      session.handsFree.stop(true);
    } else {
      closeDrawer();
      setBarsVisible(false);
      session.handsFree.start();
      renderHandsFreeControlPill();
    }
  });

  body.querySelector("#tool-radar")?.addEventListener("click", () => openRadarDrawer());
  body.querySelector("#tool-marks")?.addEventListener("click", () => openMarksDrawer());

  body.querySelector("#tool-pomodoro")?.addEventListener("click", () => {
    if (ReadingPomodoro.running) ReadingPomodoro.togglePause();
    else ReadingPomodoro.start(25);
    openToolsDrawer();
  });

  body.querySelectorAll("[data-pomo-min]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = Number(btn.getAttribute("data-pomo-min"));
      ReadingPomodoro.start(m);
      session.ctx.showToast(`بدأت جلسة قراءة هادئة لمدة ${m} دقيقة.`, "success");
      closeDrawer();
    });
  });

  body.querySelector("#btn-pomo-stop")?.addEventListener("click", () => {
    ReadingPomodoro.stop(true);
    openToolsDrawer();
  });

  body.querySelector("#tool-orientation")?.addEventListener("click", async () => {
    const cycle = { unlock: "portrait", portrait: "landscape", landscape: "unlock" };
    const next = cycle[session.orientationLock] || "unlock";
    session.orientationLock = next;
    await ScreenControl.lockOrientation(next);
    session.ctx.showToast(
      next === "portrait"
        ? "تم قفل الشاشة عمودياً."
        : next === "landscape"
        ? "تم قفل الشاشة أفقياً."
        : "تم إلغاء قفل الاتجاه.",
      "default",
      2000
    );
    openToolsDrawer();
  });

  ReaderErgonomics.bindSection(body, async (e) => {
    const btn = e.currentTarget;
    const next = Store.prefs.readerKeepAwake === false;
    btn.classList.toggle("on", next);
    await updatePreferences({ readerKeepAwake: next });
    ScreenControl.keepAwake(next).catch(() => {});
    ReaderErgonomics.refreshKeep();
  });
}

function renderHandsFreeControlPill() {
  session.rootEl?.querySelector("#reader-autoscroll-bar")?.remove();
  if (!session.handsFree?.active) return;

  const bar = document.createElement("div");
  bar.id = "reader-autoscroll-bar";
  bar.className = "reader-floating-pill reader-autoscroll-bar";
  bar.innerHTML = `
    <button type="button" id="hf-slower" style="color:#fff;" aria-label="أبطأ"><i data-lucide="minus"></i></button>
    <span id="hf-speed-lbl">سرعة ${session.handsFree.speedLevel}</span>
    <button type="button" id="hf-faster" style="color:#fff;" aria-label="أسرع"><i data-lucide="plus"></i></button>
    <button type="button" id="hf-pause" style="color:#fff;" aria-label="إيقاف مؤقت"><i data-lucide="${session.handsFree.paused ? "play" : "pause"}"></i></button>
    <button type="button" id="hf-stop" style="color:#fff;" aria-label="إنهاء"><i data-lucide="x"></i></button>
  `;
  session.rootEl.appendChild(bar);
  session.ctx.refreshIcons(bar);

  bar.querySelector("#hf-slower").onclick = () => {
    const s = session.handsFree.setSpeed(session.handsFree.speedLevel - 1);
    bar.querySelector("#hf-speed-lbl").textContent = `سرعة ${s}`;
  };
  bar.querySelector("#hf-faster").onclick = () => {
    const s = session.handsFree.setSpeed(session.handsFree.speedLevel + 1);
    bar.querySelector("#hf-speed-lbl").textContent = `سرعة ${s}`;
  };
  bar.querySelector("#hf-pause").onclick = () => {
    session.handsFree.togglePause();
    renderHandsFreeControlPill();
  };
  bar.querySelector("#hf-stop").onclick = () => {
    session.handsFree.stop(true);
    bar.remove();
  };
}

function openTocDrawer() {
  const items = session.toc.length
    ? session.toc
    : Array.from({ length: Math.min(20, session.allowedMaxPage || session.totalPages) }, (_, idx) => {
        const step = Math.max(1, Math.floor((session.allowedMaxPage || session.totalPages) / 20));
        const p = Math.min(session.allowedMaxPage || session.totalPages, idx * step + 1);
        return { title: `صفحة ${p}`, page: p };
      });

  const body = openDrawer("toc", {
    title: "فهرس الفصول",
    icon: "list-tree",
    bodyHtml: `
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${items
          .map(
            (item) => `
          <button type="button" class="toc-item-btn ${item.page === session.currentPage ? "current" : ""}" data-jump-page="${item.page}">
            <span class="dir-auto">${session.ctx.escapeHtml(item.title)}</span>
            <small style="color:var(--reader-muted);">${item.page}</small>
          </button>
        `
          )
          .join("")}
      </div>
    `
  });

  body?.querySelectorAll("[data-jump-page]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = Number(btn.getAttribute("data-jump-page"));
      closeDrawer();
      setCurrentPage(target, { recordJumpBack: true, scrollToPage: true });
    });
  });
}

async function ensureAllPagesTextExtracted(upToPage, onStatus) {
  if (session.format !== "pdf" || !session.pdfDoc) return;
  const maxP = Math.min(session.allowedMaxPage || session.totalPages, upToPage || session.totalPages);
  for (let p = 1; p <= maxP; p++) {
    if (session.pagesTextCache[p - 1] !== undefined) continue;
    try {
      const page = await session.pdfDoc.getPage(p);
      const tc = await page.getTextContent();
      session.pagesTextCache[p - 1] = cleanArabicPresentationText(tc.items.map((it) => it.str || "").join(" "));
      if (onStatus && p % 8 === 0) onStatus(Math.round((p / maxP) * 100));
    } catch (_) {
      session.pagesTextCache[p - 1] = "";
    }
  }
}

function openSearchDrawer() {
  const body = openDrawer("search", {
    title: "البحث الذكي داخل الكتاب",
    icon: "search",
    bodyHtml: `
      <div class="input-action-row">
        <input type="search" id="reader-search-input" class="field-input" placeholder="ابحث عن كلمة أو عبارة (يتجاوز التشكيل والهمزات)..." dir="auto" />
        <button type="button" class="btn btn-primary" id="btn-reader-run-search">بحث</button>
      </div>
      <div id="reader-search-status" style="font-size:0.8rem;color:var(--reader-muted);"></div>
      <div id="reader-search-results" style="display:flex;flex-direction:column;gap:8px;"></div>
    `
  });

  if (!body) return;
  const input = body.querySelector("#reader-search-input");
  const statusEl = body.querySelector("#reader-search-status");
  const resEl = body.querySelector("#reader-search-results");
  input?.focus();

  const runSearch = async () => {
    const q = input.value.trim();
    if (q.length < 2) {
      statusEl.textContent = "اكتب حرفين على الأقل للبحث.";
      return;
    }
    if (session.isScannedPdf) {
      statusEl.textContent = "هذا الملف مصوّر بالماسح الضوئي ولا يحتوي على طبقة نصية قابلة للبحث.";
      return;
    }

    statusEl.textContent = "جاري فحص صفحات الكتاب...";
    await ensureAllPagesTextExtracted(session.allowedMaxPage || session.totalPages, (pct) => {
      statusEl.textContent = `جاري فهرسة النص... ${pct}%`;
    });

    const hits = searchBookPages(session.pagesTextCache.slice(0, session.allowedMaxPage || session.totalPages), q, {
      chapterResolver: (p) => getCurrentChapterTitle(p)
    });

    statusEl.textContent = hits.length > 0 ? `تم العثور على ${hits.length} نتيجة.` : "لم نجد نتائج مطابقة داخل الكتاب.";
    resEl.innerHTML = hits
      .map(
        (h) => `
      <button type="button" class="search-hit-btn" data-hit-page="${h.page}">
        <div style="min-width:0;display:flex;flex-direction:column;gap:4px;">
          <strong style="font-size:0.84rem;">صفحة ${h.page} ${h.chapter ? `• ${session.ctx.escapeHtml(h.chapter)}` : ""}</strong>
          <small class="dir-auto" style="color:var(--reader-muted);line-height:1.6;">${session.ctx.escapeHtml(h.snippet)}</small>
        </div>
        <i data-lucide="arrow-up-left" style="width:16px;height:16px;flex-shrink:0;"></i>
      </button>
    `
      )
      .join("");
    session.ctx.refreshIcons(resEl);

    resEl.querySelectorAll("[data-hit-page]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const page = Number(btn.getAttribute("data-hit-page"));
        closeDrawer();
        setCurrentPage(page, { recordJumpBack: true, scrollToPage: true });
      });
    });
  };

  body.querySelector("#btn-reader-run-search")?.addEventListener("click", runSearch);
  input?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") runSearch();
  });
}

async function openRadarDrawer() {
  const body = openDrawer("radar", {
    title: "رادار الشخصيات والأماكن",
    icon: "radar",
    bodyHtml: `
      <p style="font-size:0.82rem;color:var(--reader-muted);">
        يمسح الصفحات من 1 حتى صفحتك الحالية (${session.currentPage}) فقط — حماية تامة من حرق الفصول القادمة.
      </p>
      <div id="radar-content-slot" style="display:flex;flex-direction:column;gap:12px;">
        <div class="skeleton" style="height:56px;"></div>
        <div class="skeleton" style="height:56px;"></div>
      </div>
    `
  });

  if (!body) return;
  const slot = body.querySelector("#radar-content-slot");

  if (session.isScannedPdf) {
    slot.innerHTML = `<p style="font-size:0.86rem;color:var(--reader-muted);">الرادار يعمل مع الكتب النصية وملفات EPUB وTXT.</p>`;
    return;
  }

  await ensureAllPagesTextExtracted(session.currentPage);
  const radar = buildSpoilerFreeRadar(session.pagesTextCache, session.currentPage);

  if (radar.characters.length === 0 && radar.places.length === 0) {
    slot.innerHTML = `<p style="font-size:0.86rem;color:var(--reader-muted);text-align:center;padding:18px 0;">اقرأ بضع صفحات إضافية ليرصد الرادار الشخصيات والأماكن المتكررة في هذا العمل.</p>`;
    return;
  }

  const renderGroup = (label, icon, items) =>
    items.length === 0
      ? ""
      : `
      <div>
        <div class="field-label" style="margin-bottom:8px;display:inline-flex;align-items:center;gap:6px;">
          <i data-lucide="${icon}" style="width:15px;height:15px;"></i>
          <span>${label}</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${items
            .map(
              (item) => `
            <button type="button" class="radar-chip-row" data-radar-page="${item.firstPage}">
              <div style="min-width:0;display:flex;flex-direction:column;gap:2px;">
                <strong>${session.ctx.escapeHtml(item.name)}</strong>
                <small style="color:var(--reader-muted);">أول ظهور: ص ${item.firstPage} • آخر ظهور: ص ${item.lastPage}</small>
              </div>
              <span class="stat-pill neutral">${item.count} مرة</span>
            </button>
          `
            )
            .join("")}
        </div>
      </div>
    `;

  slot.innerHTML = `
    ${renderGroup("الشخصيات المرصودة حتى الآن", "users", radar.characters)}
    ${renderGroup("الأماكن والمعالم", "map-pin", radar.places)}
  `;
  session.ctx.refreshIcons(slot);

  slot.querySelectorAll("[data-radar-page]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = Number(btn.getAttribute("data-radar-page"));
      closeDrawer();
      setCurrentPage(p, { recordJumpBack: true, scrollToPage: true });
    });
  });
}

function openMarksDrawer() {
  const bookMarks = Store.bookmarksAndHighlights.filter((m) => m.bookId === session.bookId);
  let chosenIcon = "bookmark";

  const body = openDrawer("marks", {
    title: "العلامات والتظليلات",
    icon: "bookmark-check",
    bodyHtml: `
      <div class="review-composer" style="background:var(--reader-surface);border-color:var(--reader-border);">
        <strong style="font-size:0.86rem;">إضافة علامة مرجعية لصفحة ${session.currentPage}</strong>
        <div class="chips-scroll" style="padding:0;">
          ${BOOKMARK_ICONS.map(
            (b) => `
            <button type="button" class="filter-chip chip-compact ${b.id === chosenIcon ? "active" : ""}" data-bm-icon="${b.id}">
              <i data-lucide="${b.icon}"></i>
              <span>${b.label}</span>
            </button>
          `
          ).join("")}
        </div>
        <input type="text" id="input-bm-note" class="field-input" placeholder="ملاحظة قصيرة لهذا الموضع (اختياري)..." />
        <button type="button" class="btn btn-primary btn-sm" id="btn-add-bm-now" style="align-self:flex-start;">
          <i data-lucide="plus"></i>
          <span>حفظ العلامة</span>
        </button>
      </div>

      ${
        bookMarks.length === 0
          ? `<p style="font-size:0.85rem;color:var(--reader-muted);text-align:center;padding:12px 0;">لا توجد علامات أو تظليلات محفوظة لهذا الكتاب بعد.</p>`
          : `
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${bookMarks
            .map(
              (m) => `
            <div class="toc-item-btn" style="flex-direction:column;align-items:stretch;gap:6px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <button type="button" data-mark-jump="${m.page}" style="display:inline-flex;align-items:center;gap:6px;font-weight:700;color:var(--reader-fg);">
                  <i data-lucide="${m.kind === "highlight" ? "highlighter" : m.icon || "bookmark"}" style="width:16px;height:16px;color:var(--reader-accent);"></i>
                  <span>صفحة ${m.page}</span>
                </button>
                <div style="display:inline-flex;gap:6px;">
                  ${
                    m.text
                      ? `<button type="button" class="reader-chrome-btn" style="width:32px;height:32px;" data-mark-quote="${session.ctx.escapeHtml(m.id)}" aria-label="بطاقة اقتباس"><i data-lucide="image"></i></button>`
                      : ""
                  }
                  <button type="button" class="reader-chrome-btn" style="width:32px;height:32px;" data-mark-del="${session.ctx.escapeHtml(m.id)}" aria-label="حذف"><i data-lucide="trash-2"></i></button>
                </div>
              </div>
              ${m.text ? `<p class="dir-auto" style="font-size:0.85rem;line-height:1.65;">«${session.ctx.escapeHtml(m.text)}»</p>` : ""}
              ${m.note ? `<small style="color:var(--reader-muted);">${session.ctx.escapeHtml(m.note)}</small>` : ""}
            </div>
          `
            )
            .join("")}
        </div>
      `
      }
    `
  });

  if (!body) return;

  body.querySelectorAll("[data-bm-icon]").forEach((btn) => {
    btn.addEventListener("click", () => {
      chosenIcon = btn.getAttribute("data-bm-icon");
      body.querySelectorAll("[data-bm-icon]").forEach((b) => b.classList.toggle("active", b === btn));
    });
  });

  body.querySelector("#btn-add-bm-now")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    try {
      const note = body.querySelector("#input-bm-note").value.trim();
      await addBookmarkOrHighlight({
        kind: "bookmark",
        bookId: session.bookId,
        bookTitle: session.title,
        bookAuthor: session.authorName,
        isLocal: session.source === "local",
        page: session.currentPage,
        chapterTitle: getCurrentChapterTitle(),
        icon: chosenIcon,
        note
      });
      haptic("success");
      session.ctx.showToast("تم حفظ العلامة المرجعية.", "success", 1800);
      updateProgressChrome();
      openMarksDrawer();
    } catch (err) {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      session.ctx.showToast(err?.message || "تعذر حفظ العلامة المرجعية.", "danger");
    }
  });

  body.querySelectorAll("[data-mark-jump]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = Number(btn.getAttribute("data-mark-jump"));
      closeDrawer();
      setCurrentPage(p, { recordJumpBack: true, scrollToPage: true });
    });
  });

  body.querySelectorAll("[data-mark-quote]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = bookMarks.find((x) => x.id === btn.getAttribute("data-mark-quote"));
      if (target?.text) openQuoteStudioDrawer(target.text);
    });
  });

  body.querySelectorAll("[data-mark-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ok = await session.ctx.confirmAction({
        title: "حذف الإشارة",
        message: "هل أنت متأكد من حذف هذه العلامة أو التظليل نهائياً؟",
        confirmLabel: "نعم، احذف",
        cancelLabel: "إلغاء",
        danger: true,
        icon: "trash-2"
      });
      if (!ok) return;

      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");
      try {
        await deleteBookmarkOrHighlight(btn.getAttribute("data-mark-del"));
        session.ctx.showToast("تم حذف الإشارة.", "default", 2000);
        updateProgressChrome();
        if (session.format !== "pdf") renderActiveReadingMode();
        openMarksDrawer();
      } catch (err) {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
        session.ctx.showToast(err?.message || "تعذر حذف الإشارة.", "danger");
      }
    });
  });
}

async function openQuoteStudioDrawer(quoteText) {
  let themeId = "paper";
  let aspect = "portrait";

  const body = openDrawer("quote", {
    title: "استوديو بطاقة الاقتباس",
    icon: "image",
    bodyHtml: `
      <div style="display:flex;justify-content:center;">
        <img id="quote-card-preview-img" class="quote-canvas-preview" alt="معاينة بطاقة الاقتباس" />
      </div>

      <div class="chips-scroll is-centered-safe" style="padding:0;">
        ${QUOTE_CARD_THEMES.map(
          (t) => `<button type="button" class="filter-chip chip-compact ${t.id === themeId ? "active" : ""}" data-qtheme="${t.id}">${t.label}</button>`
        ).join("")}
      </div>

      <div style="display:flex;gap:8px;justify-content:center;">
        <button type="button" class="filter-chip chip-compact active" data-qaspect="portrait">طولي (ستوري)</button>
        <button type="button" class="filter-chip chip-compact" data-qaspect="square">مربّع (منشور)</button>
      </div>

      <button type="button" class="btn btn-primary btn-block" id="btn-share-quote-card">
        <i data-lucide="share-2"></i>
        <span>حفظ أو مشاركة البطاقة</span>
      </button>
    `
  });

  if (!body) return;
  const imgEl = body.querySelector("#quote-card-preview-img");

  const rebuild = async () => {
    try {
    const { dataUrl } = await renderQuoteCardToBlob({
      quoteText,
      bookTitle: session.title,
      authorName: session.authorName,
      themeId,
      aspect
    });
    if (imgEl) imgEl.src = dataUrl;
    } catch (_) {
      session.ctx.showToast("تعذر تجهيز معاينة بطاقة الاقتباس حالياً.", "danger");
    }
  };

  body.querySelectorAll("[data-qtheme]").forEach((btn) => {
    btn.addEventListener("click", () => {
      themeId = btn.getAttribute("data-qtheme");
      body.querySelectorAll("[data-qtheme]").forEach((b) => b.classList.toggle("active", b === btn));
      rebuild();
    });
  });

  body.querySelectorAll("[data-qaspect]").forEach((btn) => {
    btn.addEventListener("click", () => {
      aspect = btn.getAttribute("data-qaspect");
      body.querySelectorAll("[data-qaspect]").forEach((b) => b.classList.toggle("active", b === btn));
      rebuild();
    });
  });

  body.querySelector("#btn-share-quote-card")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await shareOrDownloadQuoteCard({
        quoteText,
        bookTitle: session.title,
        authorName: session.authorName,
        themeId,
        aspect
      });
      session.ctx.showToast("بطاقة الاقتباس جاهزة!", "success");
    } catch (_) {
      session.ctx.showToast("تعذر حفظ البطاقة حالياً.", "danger");
    } finally {
      btn.disabled = false;
    }
  });

  rebuild();
}

async function openDictionaryDrawer(wordText) {
  const body = openDrawer("dict", {
    title: "المعجم السريع والبحث الدلالي",
    icon: "book-a",
    bodyHtml: `
      <div class="skeleton" style="height:24px;width:45%;"></div>
      <div class="skeleton" style="height:68px;width:100%;"></div>
    `
  });

  if (!body) return;
  const result = await lookupArabicWord(wordText, session.pagesTextCache, session.currentPage);

  body.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:12px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
        <h3 style="font-size:1.2rem;">${session.ctx.escapeHtml(result.word)}</h3>
        ${result.sourceLabel ? `<span class="stat-pill neutral">${session.ctx.escapeHtml(result.sourceLabel)}</span>` : ""}
      </div>

      ${
        result.definition
          ? `<p style="font-size:0.92rem;line-height:1.85;white-space:pre-line;">${session.ctx.escapeHtml(result.definition)}</p>`
          : `<p style="font-size:0.88rem;color:var(--reader-muted);">لم يتوفر تعريف مختصر مباشر لهذه الكلمة، يمكنك فتحها في معجم المعاني العربي.</p>`
      }

      <a href="${session.ctx.escapeHtml(result.externalUrl)}" target="_blank" rel="noopener" class="btn btn-soft btn-sm" style="align-self:flex-start;">
        <i data-lucide="external-link"></i>
        <span>فتح في معجم المعاني</span>
      </a>

      ${
        result.inBookHits.length > 0
          ? `
        <div>
          <div class="field-label" style="margin-bottom:8px;">مواضع ورودها في الكتاب حتى صفحتك (${result.inBookHits.length})</div>
          <div style="display:flex;flex-direction:column;gap:6px;">
            ${result.inBookHits
              .map(
                (h) => `
              <button type="button" class="search-hit-btn" data-dict-page="${h.page}">
                <div style="min-width:0;">
                  <strong>صفحة ${h.page}</strong>
                  <small style="display:block;color:var(--reader-muted);">${session.ctx.escapeHtml(h.snippet)}</small>
                </div>
              </button>
            `
              )
              .join("")}
          </div>
        </div>
      `
          : ""
      }
    </div>
  `;
  session.ctx.refreshIcons(body);

  body.querySelectorAll("[data-dict-page]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = Number(btn.getAttribute("data-dict-page"));
      closeDrawer();
      setCurrentPage(p, { recordJumpBack: true, scrollToPage: true });
    });
  });
}

/* ============================================================================
 * 9. بناء واجهة القارئ وفتح الكتاب وإغلاقه بنظافة تامة
 * ========================================================================== */

function mountReaderShell(root) {
  const activeCount = ReaderAudio.getState().activeCount;
  root.innerHTML = `
    <div id="reader-brightness-veil" class="reader-brightness-veil"></div>

    <!-- شاشة تحميل الكتاب الهادئة -->
    <div id="reader-loading-overlay" class="reader-loading-overlay">
      <div class="reader-loading-cover">
        ${
          session.coverUrl
            ? `<img src="${session.ctx.escapeHtml(session.coverUrl)}" alt="" />`
            : `<i data-lucide="book-open" style="width:36px;height:36px;color:var(--crimson-primary);"></i>`
        }
      </div>
      <div class="reader-loading-title dir-auto">${session.ctx.escapeHtml(session.title)}</div>
      <div id="reader-loading-status" class="reader-loading-status">جاري تجهيز صفحات الكتاب...</div>
      <div class="reader-loading-bar"><div id="reader-loading-bar-fill" class="reader-loading-bar-fill"></div></div>
      <button type="button" class="btn btn-ghost btn-sm" id="btn-reader-cancel-load" style="margin-top:8px;">
        <span>إغلاق</span>
      </button>
    </div>

    <!-- الشريط العلوي المختصر (الطبقة الأولى) -->
    <header class="reader-topbar">
      <div class="reader-topbar-start">
        <button type="button" class="reader-chrome-btn" id="btn-reader-close" aria-label="إغلاق القارئ">
          <i data-lucide="arrow-right"></i>
        </button>
        <div class="reader-topbar-title-wrap">
          <strong class="reader-topbar-title dir-auto">${session.ctx.escapeHtml(session.title)}</strong>
          <span id="reader-topbar-chapter" class="reader-topbar-chapter"></span>
        </div>
      </div>

      <div class="reader-topbar-end">
        <button type="button" class="reader-chrome-btn" id="btn-reader-toc" aria-label="فهرس الفصول">
          <i data-lucide="list-tree"></i>
        </button>
        <button type="button" class="reader-chrome-btn" id="btn-reader-search" aria-label="بحث داخل الكتاب">
          <i data-lucide="search"></i>
        </button>
        <button type="button" class="reader-chrome-btn" id="btn-reader-bookmark" aria-label="العلامات المرجعية">
          <i data-lucide="bookmark"></i>
        </button>
      </div>
    </header>

    <!-- مسرح القراءة -->
    <div id="reader-stage" class="reader-stage">
      <div id="reader-viewport" class="reader-viewport">
        <div id="reader-pages-host" class="reader-pages-host"></div>
      </div>

      <!-- أزرار التقليب الأفقي -->
      <div id="reader-horiz-nav" class="reader-horiz-nav hidden">
        <button type="button" class="reader-chrome-btn" id="btn-horiz-prev" aria-label="الصفحة السابقة">
          <i data-lucide="chevron-right"></i>
        </button>
        <span id="horiz-page-indicator" style="font-size:0.82rem;font-weight:700;min-width:64px;text-align:center;">1 / 1</span>
        <button type="button" class="reader-chrome-btn" id="btn-horiz-next" aria-label="الصفحة التالية">
          <i data-lucide="chevron-left"></i>
        </button>
      </div>
    </div>

    <!-- شريط التكبير والتصغير الاختياري العائم -->
    <div id="reader-zoom-pill" class="reader-zoom-pill hidden" aria-label="التحكم بالتكبير">
      <button type="button" id="btn-zoom-in" aria-label="تكبير">+</button>
      <button type="button" id="btn-zoom-reset" class="zoom-reset-btn" aria-label="إعادة الضبط">100%</button>
      <button type="button" id="btn-zoom-out" aria-label="تصغير">−</button>
    </div>

    <!-- مؤشر القراءة النحيف أسفل الصفحة -->
    <div id="reader-slim-footer" class="reader-slim-footer">
      <span id="reader-slim-left"></span>
      <span id="reader-slim-right"></span>
      <div class="reader-slim-progress"><div id="reader-slim-progress-fill" class="reader-slim-progress-fill"></div></div>
    </div>

    <!-- الشريط السفلي (شريط التمرير + 4 أيقونات الطبقة الثانية النظيفة) -->
    <footer class="reader-bottombar">
      <div class="reader-scrubber-wrap">
        <span id="reader-scrub-page" class="reader-scrubber-meta">1 / 1</span>
        <input type="range" id="reader-scrubber" class="reader-scrubber-input" min="1" max="1" value="1" />
        <span id="reader-scrub-pct" class="reader-scrubber-meta">0%</span>
        <div id="reader-scrub-tooltip" class="reader-scrubber-tooltip hidden"></div>
      </div>

      <div class="reader-tier-actions">
        <button type="button" class="reader-tier-btn" id="btn-tier-appearance">
          <i data-lucide="palette"></i>
          <span>المظهر والخط</span>
        </button>
        <button type="button" class="reader-tier-btn ${activeCount > 0 ? "active" : ""}" id="btn-tier-audio">
          <i data-lucide="music-2"></i>
          <span>الأجواء</span>
          ${activeCount > 0 ? `<span class="reader-tier-count" id="audio-tier-badge">${activeCount}</span>` : ""}
        </button>
        <button type="button" class="reader-tier-btn" id="btn-tier-tools">
          <i data-lucide="sliders-horizontal"></i>
          <span>أدوات التركيز</span>
        </button>
        <button type="button" class="reader-tier-btn" id="btn-tier-mode">
          <i data-lucide="book-open-text"></i>
          <span id="lbl-tier-mode">${Store.prefs.readerMode === "horizontal" ? "أفقي" : "عمودي"}</span>
        </button>
      </div>
    </footer>

    <!-- شريط التظليل عند تحديد النص: للكتب المحلية فقط، كتب الجسر محمية من التحديد/النسخ -->
    ${session.protectedContent ? "" : `
    <div id="reader-selection-bar" class="reader-selection-bar hidden">
      ${HIGHLIGHT_COLORS.map(
        (c) => `<button type="button" class="hl-color-dot ${c.id}" data-hl-color="${c.id}" aria-label="${c.label}"></button>`
      ).join("")}
      <button type="button" class="sel-action-btn" id="btn-sel-note"><i data-lucide="sticky-note"></i><span>ملاحظة</span></button>
      <button type="button" class="sel-action-btn" id="btn-sel-quote"><i data-lucide="image"></i><span>بطاقة</span></button>
      <button type="button" class="sel-action-btn" id="btn-sel-dict"><i data-lucide="book-a"></i><span>معجم</span></button>
      <button type="button" class="sel-action-btn" id="btn-sel-copy"><i data-lucide="copy"></i><span>نسخ</span></button>
    </div>`}

    <!-- حاوية لوحات الطبقة الثانية -->
    <div id="reader-drawer-host"></div>
  `;

  session.ctx.refreshIcons(root);
  bindReaderChromeEvents(root);
}

function bindReaderChromeEvents(root) {
  root.querySelector("#btn-reader-close")?.addEventListener("click", closeReader);
  root.querySelector("#btn-reader-cancel-load")?.addEventListener("click", closeReader);
  root.querySelector("#btn-reader-toc")?.addEventListener("click", openTocDrawer);
  root.querySelector("#btn-reader-search")?.addEventListener("click", openSearchDrawer);
  root.querySelector("#btn-reader-bookmark")?.addEventListener("click", openMarksDrawer);

  root.querySelector("#btn-tier-appearance")?.addEventListener("click", openAppearanceDrawer);
  root.querySelector("#btn-tier-audio")?.addEventListener("click", openAudioDrawer);
  root.querySelector("#btn-tier-tools")?.addEventListener("click", openToolsDrawer);
  root.querySelector("#btn-tier-mode")?.addEventListener("click", async () => {
    haptic("light");
    const next = Store.prefs.readerMode === "horizontal" ? "vertical" : "horizontal";
    await updatePreferences({ readerMode: next });
    const lbl = root.querySelector("#lbl-tier-mode");
    if (lbl) lbl.textContent = next === "horizontal" ? "أفقي" : "عمودي";
    renderActiveReadingMode();
  });

  // أزرار شريط التكبير والتصغير الاختياري
  root.querySelector("#btn-zoom-in")?.addEventListener("click", () => {
    haptic("light");
    setZoomScale(session.zoomScale + 0.15, { persist: true });
  });
  root.querySelector("#btn-zoom-out")?.addEventListener("click", () => {
    haptic("light");
    setZoomScale(session.zoomScale - 0.15, { persist: true });
  });
  root.querySelector("#btn-zoom-reset")?.addEventListener("click", () => {
    haptic("light");
    setZoomScale(1, { persist: true });
  });

  const stepAmount = () => (Boolean(Store.prefs.readerDualPage) && window.innerWidth >= 820 ? 2 : 1);
  root.querySelector("#btn-horiz-prev")?.addEventListener("click", () => setCurrentPage(session.currentPage - stepAmount()));
  root.querySelector("#btn-horiz-next")?.addEventListener("click", () => setCurrentPage(session.currentPage + stepAmount()));

  const scrubber = root.querySelector("#reader-scrubber");
  const tooltip = root.querySelector("#reader-scrub-tooltip");
  scrubber?.addEventListener("input", () => {
    const p = Number(scrubber.value);
    tooltip.textContent = `صفحة ${p} • ${getCurrentChapterTitle(p)}`;
    tooltip.classList.remove("hidden");
  });
  scrubber?.addEventListener("change", () => {
    tooltip.classList.add("hidden");
    setCurrentPage(Number(scrubber.value), { recordJumpBack: true, scrollToPage: true });
  });

  root.querySelectorAll("[data-hl-color]").forEach((dot) => {
    dot.addEventListener("click", async () => {
      if (!session.selectedText || dot.disabled) return;
      dot.disabled = true;
      const color = dot.getAttribute("data-hl-color");
      try {
      await addBookmarkOrHighlight({
        kind: "highlight",
        bookId: session.bookId,
        bookTitle: session.title,
        bookAuthor: session.authorName,
        isLocal: session.source === "local",
        page: session.currentPage,
        chapterTitle: getCurrentChapterTitle(),
        color,
        text: session.selectedText
      });
      window.getSelection?.()?.removeAllRanges();
      haptic("success");
      session.ctx.showToast("تم حفظ التظليل في إشاراتك.", "success", 1800);
      if (session.format !== "pdf") renderActiveReadingMode();
      } catch (err) {
        session.ctx.showToast(err?.message || "تعذر حفظ التظليل حالياً.", "danger");
      } finally {
        dot.disabled = false;
      }
    });
  });

  root.querySelector("#btn-sel-note")?.addEventListener("click", () => {
    const quote = session.selectedText;
    if (!quote) return;
    window.getSelection?.()?.removeAllRanges();
    const body = openDrawer("marks", {
      title: "إضافة ملاحظة على النص",
      icon: "sticky-note",
      bodyHtml: `
        <blockquote style="margin:0;padding:10px 14px;border-right:3px solid var(--reader-accent);background:var(--reader-surface);border-radius:10px;font-size:0.88rem;">
          «${session.ctx.escapeHtml(quote)}»
        </blockquote>
        <textarea id="input-hl-note-text" class="field-textarea" placeholder="اكتب ملاحظتك أو فكرتك هنا..."></textarea>
        <button type="button" class="btn btn-primary btn-block" id="btn-save-hl-note">حفظ الملاحظة والتظليل</button>
      `
    });
    body?.querySelector("#btn-save-hl-note")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      if (btn.disabled) return;
      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");
      try {
        const note = body.querySelector("#input-hl-note-text").value.trim();
        await addBookmarkOrHighlight({
          kind: "highlight",
          bookId: session.bookId,
          bookTitle: session.title,
          bookAuthor: session.authorName,
          isLocal: session.source === "local",
          page: session.currentPage,
          chapterTitle: getCurrentChapterTitle(),
          color: "amber",
          text: quote,
          note
        });
        haptic("success");
        closeDrawer();
        session.ctx.showToast("تم حفظ الملاحظة والتظليل.", "success");
      } catch (err) {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
        session.ctx.showToast(err?.message || "تعذر حفظ الملاحظة والتظليل.", "danger");
      }
    });
  });

  root.querySelector("#btn-sel-quote")?.addEventListener("click", () => {
    const quote = session.selectedText;
    if (!quote) return;
    window.getSelection?.()?.removeAllRanges();
    openQuoteStudioDrawer(quote);
  });

  root.querySelector("#btn-sel-dict")?.addEventListener("click", () => {
    const word = session.selectedText;
    if (!word) return;
    window.getSelection?.()?.removeAllRanges();
    openDictionaryDrawer(word);
  });

  root.querySelector("#btn-sel-copy")?.addEventListener("click", async () => {
    if (!session.selectedText) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("unavailable");
      await navigator.clipboard.writeText(session.selectedText);
      window.getSelection?.()?.removeAllRanges();
      session.ctx.showToast("تم نسخ النص المحدد.", "success", 1600);
    } catch (_) {
      session.ctx.showToast("تعذر نسخ النص تلقائياً.", "warning", 2600);
    }
  });

  if (session.protectedContent) {
    const blockProtected = (e) => {
      if (e.target?.closest?.("input, textarea")) return;
      e.preventDefault();
      window.getSelection?.()?.removeAllRanges();
    };
    for (const type of ["copy", "cut", "contextmenu", "selectstart", "dragstart"]) {
      root.addEventListener(type, blockProtected);
    }
  }

  bindStageGestures(root.querySelector("#reader-stage"), root.querySelector("#reader-viewport"));
}

function showWelcomeBackCapsuleIfRelevant(prevProgress) {
  const lastMark = Store.bookmarksAndHighlights.find((m) => m.bookId === session.bookId);
  const currentText = session.pagesTextCache[session.currentPage - 1] || "";
  const data = buildWelcomeBackData({
    prevProgress,
    lastNoteOrHighlight: lastMark,
    currentPageText: currentText
  });
  if (!data) return;

  const cap = document.createElement("div");
  cap.className = "reader-welcome-capsule";
  cap.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
      <span class="resume-kicker"><i data-lucide="sparkles"></i><span>وين وقفت؟ • صفحة ${data.page} (${data.percent}%)</span></span>
      <button type="button" class="reader-chrome-btn" style="width:28px;height:28px;" id="btn-close-welcome-cap" aria-label="إغلاق">
        <i data-lucide="x"></i>
      </button>
    </div>
    ${
      data.memoryText
        ? `<p class="dir-auto" style="font-size:0.83rem;color:var(--reader-muted);line-height:1.65;">«${session.ctx.escapeHtml(data.memoryText)}»</p>`
        : ""
    }
  `;
  session.rootEl.appendChild(cap);
  session.ctx.refreshIcons(cap);

  const dismiss = () => cap.remove();
  cap.querySelector("#btn-close-welcome-cap")?.addEventListener("click", dismiss);
  setTimeout(dismiss, 9000);
}

function updatePomodoroFloatingPill(state, event) {
  let pill = session.rootEl?.querySelector("#reader-pomodoro-pill");
  if (event === "complete") {
    pill?.remove();
    session.ctx?.showToast("انتهت جلسة القراءة الهادئة بنجاح!", "success", 4200);
    return;
  }
  if (!state.running) {
    pill?.remove();
    return;
  }
  if (!pill && session.rootEl) {
    pill = document.createElement("button");
    pill.type = "button";
    pill.id = "reader-pomodoro-pill";
    pill.className = "reader-floating-pill reader-pomodoro-pill";
    pill.addEventListener("click", () => ReadingPomodoro.togglePause());
    session.rootEl.appendChild(pill);
  }
  if (pill) {
    pill.innerHTML = `<i data-lucide="${state.paused ? "play" : "timer"}"></i><span>${state.formatted}</span>`;
    session.ctx.refreshIcons(pill);
  }
}

export async function openReader(opts = {}, appCtx = null) {
  const ctx = appCtx || opts.ctx || session.ctx;
  session.lastOpenOpts = opts;
  const root = document.getElementById("reader-root");
  if (!root || !ctx) return;

  if (session.isOpen) closeReader();
  const openSeq = ++session.openSeq;

  // توحيد عقد المستدعين: {source,book|localBook} و{isLocal,localBookId,bookId}
  const wantsLocal =
    opts.source === "local" || opts.isLocal === true || Boolean(opts.localBook || opts.localBookId);
  let localBook = opts.localBook || null;
  if (wantsLocal && !localBook?.fileBlob && (opts.localBookId || localBook?.id || opts.bookId)) {
    localBook =
      (await LocalVault.getLocalBook(opts.localBookId || localBook?.id || opts.bookId).catch(() => null)) ||
      localBook;
  }
  const bookIdHint = String(opts.book?.id || opts.bookId || "");
  const cloudBook =
    opts.book || (bookIdHint ? Store.books.find((b) => b.id === bookIdHint) || null : null);

  session.source = wantsLocal ? "local" : "cloud";
  session.protectedContent = session.source === "cloud";
  session.book = cloudBook;
  session.localBook = localBook;
  session.bookId =
    session.source === "local" ? localBook?.id || opts.localBookId || "" : cloudBook?.id || bookIdHint;
  session.title =
    opts.title ||
    (session.source === "local" ? localBook?.title || "مستند محلي" : cloudBook?.title || "كتاب");
  session.authorName =
    opts.authorName ||
    (session.source === "local" ? localBook?.authorName || "" : cloudBook?.authorName || "");
  session.coverUrl =
    session.source === "local" ? localBook?.coverDataUrl || "" : getBookCoverUrl(cloudBook);
  session.format = String(
    opts.format ||
      (session.source === "local" ? localBook?.format || "pdf" : cloudBook?.format || "pdf")
  ).toLowerCase();

  // فرض FLAG_SECURE داخل القارئ نفسه قبل تحميل أو عرض أي صفحة من كتاب
  // جسر (أونلاين أو أوفلاين)، وفشل مغلق على أندرويد إن لم يُؤكَّد.
  // الكتب المحلية المستوردة من جهاز المستخدم ليست محمية.
  try {
    if (session.protectedContent) {
      await ScreenControl.enforceScreenshotProtection();
    } else {
      await ScreenControl.setScreenshotProtection(false).catch(() => {});
    }
  } catch (err) {
    session.protectedContent = false;
    ctx.showToast?.(err?.message || "تعذر تفعيل حماية الشاشة، لذلك لن يُفتح الكتاب.", "danger", 4200);
    return;
  }
  if (openSeq !== session.openSeq) return; // أُغلق/استُبدل أثناء التهيئة

  session.isOpen = true;
  try {
    AppEventBus.emit(APP_EVENTS.READER_OPENED, normalizeContentItem(
      { id: session.bookId, title: session.title, authorName: session.authorName,
        coverUrl: session.coverUrl, format: session.format },
      session.source === "local" ? "local_device" : "safaqat_cloud"));
  } catch (_) {}
  session.ctx = ctx;
  session.rootEl = root;
  root.classList.toggle("reader-protected", session.protectedContent);

  session.accessMode = "full";
  session.previewPercent = 100;
  session.totalPages = 0;
  session.allowedMaxPage = 0;
  session.jumpBackPage = null;
  session.pdfDoc = null;
  session.isScannedPdf = false;
  session.fullBleed = Boolean(Store.prefs.readerFullBleed);
  session.cropMargins = Boolean(Store.prefs.readerCropMargins);
  session.zoomScale = Math.max(0.75, Math.min(2.5, Number(Store.prefs.readerZoomScale || 1)));
  session.reflowPages = [];
  session.pagesTextCache = [];
  session.toc = [];
  session.epubObjectUrls = [];
  session.pageDurationsSec = [];
  session.markedCompleted = false;
  session.openedAtMs = Date.now();
  session.lastPageChangeMs = Date.now();
  session.abortController = new AbortController();

  const prevProgress =
    session.source === "local"
      ? {
          page: session.localBook?.lastPage || 1,
          percent: session.localBook?.progressPercent || 0,
          updatedAtMs: session.localBook?.updatedAtMs || 0
        }
      : Store.readingProgress[session.bookId] || null;
  session.currentPage = Math.max(1, Number(opts.startPage || prevProgress?.page || 1));

  root.classList.remove("hidden");
  document.body.classList.add("no-scroll");
  mountReaderShell(root);
  applyReaderTypographyVars();

  session.focusLens = new FocusLensController(root);
  session.handsFree = new HandsFreeController({
    getViewport: () => root.querySelector("#reader-viewport"),
    getMode: () => Store.prefs.readerMode || "vertical",
    onNextPage: () => {
      if (session.currentPage >= (session.allowedMaxPage || session.totalPages)) return false;
      setCurrentPage(session.currentPage + 1);
      return true;
    },
    onStop: () => root.querySelector("#reader-autoscroll-bar")?.remove()
  });

  session.unsubPomodoro = ReadingPomodoro.subscribe(updatePomodoroFloatingPill);
  session.unsubAudio = ReaderAudio.subscribe((st) => {
    const audioBtn = root.querySelector("#btn-tier-audio");
    if (!audioBtn) return;
    audioBtn.classList.toggle("active", st.isPlaying);
    let badge = audioBtn.querySelector("#audio-tier-badge");
    if (st.activeCount > 0) {
      if (!badge) {
        badge = document.createElement("span");
        badge.id = "audio-tier-badge";
        badge.className = "reader-tier-count";
        audioBtn.appendChild(badge);
      }
      badge.textContent = String(st.activeCount);
    } else {
      badge?.remove();
    }
  });

  BackButton.push("reader_fullscreen", () => {
    closeReader();
    return true;
  });

  if (Store.prefs.readerKeepAwake !== false) {
    ScreenControl.keepAwake(true).catch(() => {});
  }

  const loadingOverlay = root.querySelector("#reader-loading-overlay");
  const loadingStatus = root.querySelector("#reader-loading-status");
  const loadingBar = root.querySelector("#reader-loading-bar-fill");
  const setLoadProgress = (pct, msg) => {
    if (loadingBar) loadingBar.style.width = `${Math.max(10, Math.min(100, pct))}%`;
    if (loadingStatus && msg) loadingStatus.textContent = msg;
  };

  try {
    if (session.source === "local") {
      if (!session.localBook?.fileBlob) {
        throw new Error("ملف الكتاب المحلي غير متوفر على هذا الجهاز.");
      }
      setLoadProgress(35, "جاري فتح المستند من مكتبتك...");
      const buf = await session.localBook.fileBlob.arrayBuffer();
      await hydrateLoadedBuffer(buf, session.format, setLoadProgress);
    } else {
      // إعادة فحص استحقاق النسخة الأوفلاين قبل فك تشفيرها أو فتحها:
      // متصل => فحص حي (إلغاء مؤكد يحذف النسخة ونكمل للمعاينة)،
      // غير متصل => تُفتح فقط قبل موعد إعادة الفحص ولنفس الحساب.
      let offline = null;
      const offlineMeta = await LocalVault.getOfflineCloudBookMeta(session.bookId).catch(() => null);
      if (offlineMeta) {
        setLoadProgress(30, "جاري التحقق من استحقاق نسختك المحفوظة...");
        const verdict = await revalidateOfflineBookEntitlement(session.bookId);
        if (verdict.status === "allowed") {
          if (verdict.book) session.book = verdict.book;
          offline = await LocalVault.getOfflineCloudBook(session.bookId).catch((err) => {
            if (navigator.onLine) return null; // نسخة تالفة/مفتاح مفقود: افتح أونلاين
            throw new Error("تعذر فك تشفير النسخة المحفوظة على هذا الجهاز.");
          });
        } else if (verdict.status === "locked") {
          throw new Error(
            verdict.decision?.action === "locked-owner"
              ? "هذه النسخة المحفوظة مرتبطة بحساب آخر، سجّل دخولك بذلك الحساب أو اتصل للتحقق."
              : "انتهت مهلة التحقق من اشتراكك لهذه النسخة، اتصل بالإنترنت مرة واحدة لإعادة التحقق ثم تابع القراءة."
          );
        }
        // revoked/missing: النسخة حُذفت، نكمل للفتح أونلاين/المعاينة
      }
      if (offline?.blob) {
        session.accessMode = "full";
        session.previewPercent = 100;
        setLoadProgress(40, "جاري الفتح من نسختك المحفوظة...");
        const buf = await offline.blob.arrayBuffer();
        await hydrateLoadedBuffer(buf, offline.format || session.format, setLoadProgress);
      } else {
        // تحديث بيانات الكتاب من السحابة لضمان أحدث صيغة ونسبة معاينة (المفتاح في books_private عند الجسر)
        const freshBook = (await refreshBookFromCloud(session.bookId)) || session.book;
        session.book = freshBook;
        session.format = String(freshBook?.format || session.format || "pdf").toLowerCase();

        const storageKey = extractBookStorageKey(freshBook);
        if (!storageKey && !session.bookId) {
          throw new Error("ملف هذا الكتاب غير مرفوع رقمياً بعد.");
        }

        const wantPreview = Boolean(opts.previewOnly) || !canReadBookFull(freshBook);
        setLoadProgress(25, wantPreview ? "جاري تجهيز المعاينة المجانية..." : "جاري فتح الكتاب...");

        if (session.format === "pdf") {
          try {
            let pdfRes;
            try {
              // البايتات الكاملة أولاً: نفس مسار التحميل المثبت، لا بث Range
              // الذي قد يعلّق PDF.js على صفحة بيضاء صامتة.
              const byteRes = await BridgeClient.fetchProtectedBookBytes({
                bookId: session.bookId, key: storageKey, preview: wantPreview,
                signal: session.abortController.signal,
                onProgress: (p) => setLoadProgress(p, `جاري تجهيز الكتاب ${p}%`)
              });
              pdfRes = { pdfDoc: await withTimeout(openPdfFromBytes(byteRes.buffer), 20000), accessMode: byteRes.accessMode, previewPercent: byteRes.previewPercent };
            } catch (streamErr) {
              if (streamErr?.status === 401 || streamErr?.status === 403) throw streamErr;
              setLoadProgress(45, "جاري فتح الكتاب بطريقة بديلة...");
              pdfRes = await withTimeout(openPdfViaBridge({
                bookId: session.bookId,
                key: storageKey,
                preview: wantPreview,
                onProgress: (p) => setLoadProgress(p, "جاري تجهيز صفحات الكتاب...")
              }), 25000);
            }
            session.pdfDoc = pdfRes.pdfDoc;
            session.accessMode = pdfRes.accessMode;
            session.previewPercent = pdfRes.previewPercent;
            session.totalPages = pdfRes.pdfDoc.numPages;
            session.isScannedPdf = await detectIfPdfIsScanned(pdfRes.pdfDoc);
            session.toc = await extractPdfOutline(pdfRes.pdfDoc);
          } catch (rangeErr) {
            if (rangeErr?.status === 403 && !wantPreview && rangeErr.previewPercent > 0) {
              const prevRes = await openPdfViaBridge({
                bookId: session.bookId,
                key: storageKey,
                preview: true,
                onProgress: (p) => setLoadProgress(p, "جاري فتح المعاينة المجانية...")
              });
              session.pdfDoc = prevRes.pdfDoc;
              session.accessMode = "preview";
              session.previewPercent = prevRes.previewPercent || rangeErr.previewPercent;
              session.totalPages = prevRes.pdfDoc.numPages;
              session.isScannedPdf = await detectIfPdfIsScanned(prevRes.pdfDoc);
              session.toc = await extractPdfOutline(prevRes.pdfDoc);
            } else {
              throw rangeErr;
            }
          }
        } else {
          const byteRes = await BridgeClient.fetchProtectedBookBytes({
            bookId: session.bookId,
            key: storageKey,
            preview: wantPreview,
            signal: session.abortController.signal,
            onProgress: (p) => setLoadProgress(p, `جاري تجهيز الكتاب ${p}%`)
          });
          session.accessMode = byteRes.accessMode;
          session.previewPercent = byteRes.previewPercent;
          await hydrateLoadedBuffer(byteRes.buffer, session.format, setLoadProgress);
        }

        incrementBookCounter(session.bookId, "readsCount").catch(() => {});
      }
    }

    if (!session.isOpen || openSeq !== session.openSeq) return;

    session.allowedMaxPage =
      session.accessMode === "preview"
        ? Math.max(1, Math.min(session.totalPages, Math.ceil((session.totalPages * session.previewPercent) / 100)))
        : session.totalPages;

    session.currentPage = Math.max(1, Math.min(session.allowedMaxPage, session.currentPage));

    const scrubber = root.querySelector("#reader-scrubber");
    if (scrubber) {
      scrubber.max = String(session.allowedMaxPage);
      scrubber.value = String(session.currentPage);
    }

    loadingOverlay?.classList.add("hidden");
    renderActiveReadingMode();
    setBarsVisible(true);
    showWelcomeBackCapsuleIfRelevant(prevProgress);

    session.minutesTickerId = setInterval(() => {
      if (session.isOpen && !document.hidden) {
        recordActivityMinutes({ readingMinutes: 1 }).catch(() => {});
      }
    }, 60000);
  } catch (err) {
    if (!session.isOpen) return;
    const isAuthIssue = err?.status === 401 || err?.status === 403;
    loadingStatus.textContent = err?.message || "تعذر فتح الكتاب حالياً.";
    if (loadingBar) loadingBar.style.width = "100%";

    const cancelBtn = root.querySelector("#btn-reader-cancel-load");
    if (cancelBtn && !root.querySelector("#btn-reader-retry-load")) {
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.id = "btn-reader-retry-load";
      retryBtn.className = "btn btn-primary btn-sm";
      retryBtn.innerHTML = `<span>إعادة المحاولة</span>`;
      retryBtn.onclick = () => { const o = session.lastOpenOpts; closeReader(); if (o) openReader(o, ctx); };
      cancelBtn.parentNode.insertBefore(retryBtn, cancelBtn);
    }
    if (isAuthIssue && !Store.user && cancelBtn) {
      const loginBtn = document.createElement("button");
      loginBtn.type = "button";
      loginBtn.className = "btn btn-primary btn-sm";
      loginBtn.innerHTML = `<i data-lucide="log-in"></i><span>تسجيل الدخول</span>`;
      loginBtn.onclick = () => {
        closeReader();
        ctx.promptLogin("سجّل دخولك للتحقق من اشتراكك وفتح هذا الكتاب.");
      };
      cancelBtn.parentNode.insertBefore(loginBtn, cancelBtn);
      ctx.refreshIcons(loadingOverlay);
    }
  }
}

async function hydrateLoadedBuffer(arrayBuffer, fmt, setLoadProgress) {
  if (fmt === "epub") {
    setLoadProgress(65, "جاري ترتيب فصول الكتاب...");
    const { reflowPages, toc } = await parseEpubBuffer(arrayBuffer);
    session.reflowPages = reflowPages;
    session.pagesTextCache = reflowPages.map((p) => p.plainText);
    session.toc = toc;
    session.totalPages = reflowPages.length;
    setLoadProgress(100, "جاهز للقراءة");
  } else if (fmt === "txt") {
    setLoadProgress(70, "جاري تنسيق النص العربي...");
    const { reflowPages, toc } = parseTxtBuffer(arrayBuffer, session.title);
    session.reflowPages = reflowPages;
    session.pagesTextCache = reflowPages.map((p) => p.plainText);
    session.toc = toc;
    session.totalPages = reflowPages.length;
    setLoadProgress(100, "جاهز للقراءة");
  } else {
    setLoadProgress(65, "جاري تجهيز صفحات PDF...");
    const pdfDoc = await openPdfFromBytes(arrayBuffer);
    session.pdfDoc = pdfDoc;
    session.totalPages = pdfDoc.numPages;
    session.isScannedPdf = await detectIfPdfIsScanned(pdfDoc);
    session.toc = await extractPdfOutline(pdfDoc);
    setLoadProgress(100, "جاهز للقراءة");
  }
}

export function closeReader() {
  if (!session.isOpen) return;
  session.isOpen = false;
  try {
    AppEventBus.emit(APP_EVENTS.READER_CLOSED, { id: session.bookId, title: session.title });
  } catch (_) {}
  session.openSeq += 1;
  const wasProtected = session.protectedContent;
  session.protectedContent = false;
  session.selectedText = "";
  window.getSelection?.()?.removeAllRanges();

  session.abortController?.abort();
  clearInterval(session.minutesTickerId);
  clearTimeout(session.progressSaveTimerId);
  clearTimeout(session.barsAutoHideTimerId);
  clearTimeout(session.edgeHudTimerId);
  clearTimeout(session.zoomRerenderTimerId);

  teardownPageObservers();
  closeDrawer();
  session.focusLens?.destroy();
  session.handsFree?.stop(false);
  session.unsubPomodoro?.();
  session.unsubAudio?.();
  ReaderAudio.stopAll();
  ReadingPomodoro.stop(false);

  document.removeEventListener("selectionchange", handleTextSelectionChange);
  BackButton.remove("reader_fullscreen");
  ScreenControl.keepAwake(false).catch(() => {});

  if (session.orientationLock !== "unlock") {
    session.orientationLock = "unlock";
    ScreenControl.lockOrientation("unlock").catch(() => {});
  }

  for (const url of session.epubObjectUrls) {
    URL.revokeObjectURL(url);
  }
  session.epubObjectUrls = [];

  try {
    session.pdfDoc?.destroy();
  } catch (_) {}
  session.pdfDoc = null;

  if (session.rootEl) {
    session.rootEl.classList.add("hidden");
    session.rootEl.classList.remove("reader-protected");
    // تفريغ المحتوى بالكامل قبل رفع FLAG_SECURE
    session.rootEl.innerHTML = "";
  }
  document.body.classList.remove("no-scroll");
  if (wasProtected) {
    requestAnimationFrame(() => {
      if (!session.isOpen) ScreenControl.setScreenshotProtection(false).catch(() => {});
    });
  }
}

export const ReaderEngine = {
  open: openReader,
  close: closeReader,
  isOpen: () => session.isOpen
};
