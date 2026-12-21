/* ============================================================================
 * منصة «ص» — أدوات القارئ الاحترافي المتكاملة
 * البحث الذكي، رادار الشخصيات والأماكن (بلا حرق)، المعجم السريع،
 * استوديو بطاقات الاقتباس الفنية، عدسة التركيز، القراءة الحرة، وكبسولة العودة
 * ========================================================================== */

import { normalizeArabic } from "./core-sync.js";
import { haptic, ShareBridge } from "./native-bridge.js";

/* ============================================================================
 * 1. ثوابت التظليل الدلالي والعلامات المرجعية بالأيقونات (صفر إيموجي)
 * ========================================================================== */

export const HIGHLIGHT_COLORS = [
  { id: "amber", label: "اقتباس ملهم", hex: "#F5B82E" },
  { id: "crimson", label: "معلومة محورية", hex: "#E04F4F" },
  { id: "emerald", label: "فكرة للتطبيق", hex: "#27AE60" },
  { id: "sky", label: "للمراجعة لاحقاً", hex: "#3498DB" }
];

export const BOOKMARK_ICONS = [
  { id: "bookmark", label: "موضع التوقف", icon: "bookmark" },
  { id: "quote", label: "اقتباس مميز", icon: "quote" },
  { id: "sparkles", label: "مشهد مفصلي", icon: "sparkles" },
  { id: "lightbulb", label: "فكرة مهمة", icon: "lightbulb" },
  { id: "flag", label: "للرجوع لاحقاً", icon: "flag" }
];

/* ============================================================================
 * 2. معالج النص العربي (يفك أشكال العرض في ملفات PDF القديمة) والبحث الذكي
 * ========================================================================== */

export function cleanArabicPresentationText(rawText) {
  return String(rawText || "")
    .normalize("NFKC")
    .replace(/\u200F|\u200E|\u202A|\u202B|\u202C|\u202D|\u202E/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function searchBookPages(pagesTextList, rawQuery, { maxResults = 60, chapterResolver = null } = {}) {
  const normQuery = normalizeArabic(rawQuery);
  if (normQuery.length < 2) return [];

  const tokens = normQuery.split(" ").filter(Boolean);
  const results = [];

  for (let i = 0; i < pagesTextList.length; i++) {
    const pageNum = i + 1;
    const rawPage = cleanArabicPresentationText(pagesTextList[i] || "");
    if (!rawPage) continue;

    const normPage = normalizeArabic(rawPage);
    if (!tokens.every((t) => normPage.includes(t))) continue;

    // استخراج مقتطف سياقي حول أول مطابقة فعلية داخل النص الأصلي
    const snippet = buildMatchSnippet(rawPage, tokens);
    results.push({
      page: pageNum,
      chapter: typeof chapterResolver === "function" ? chapterResolver(pageNum) : "",
      snippet,
      exactMatches: countNormalizedOccurrences(normPage, normQuery)
    });

    if (results.length >= maxResults) break;
  }

  return results;
}

function countNormalizedOccurrences(haystack, needle) {
  if (!needle) return 0;
  let count = 0;
  let pos = 0;
  while ((pos = haystack.indexOf(needle, pos)) !== -1) {
    count += 1;
    pos += needle.length;
  }
  return count;
}

function buildMatchSnippet(rawText, normTokens) {
  const words = rawText.split(/\s+/);
  let hitIdx = 0;

  for (let i = 0; i < words.length; i++) {
    const nw = normalizeArabic(words[i]);
    if (normTokens.some((tok) => nw.includes(tok))) {
      hitIdx = i;
      break;
    }
  }

  const start = Math.max(0, hitIdx - 8);
  const end = Math.min(words.length, hitIdx + 12);
  const prefix = start > 0 ? "... " : "";
  const suffix = end < words.length ? " ..." : "";
  return `${prefix}${words.slice(start, end).join(" ")}${suffix}`;
}

/* ============================================================================
 * 3. رادار الشخصيات والأماكن (يمسح حتى الصفحة الحالية فقط بلا أي حرق)
 * ========================================================================== */

const ARABIC_STOP_WORDS = new Set([
  "من", "في", "على", "الى", "عن", "مع", "هذا", "هذه", "ذلك", "تلك", "التي", "الذي", "الذين",
  "كان", "كانت", "كانوا", "يكون", "تكون", "ليس", "ليست", "ان", "انها", "انه", "انهم", "لكن",
  "ولكن", "كما", "مثل", "حيث", "حين", "عند", "عندما", "بعد", "قبل", "بين", "حول", "فوق", "تحت",
  "امام", "خلف", "داخل", "خارج", "منذ", "حتى", "اليوم", "الليله", "الصباح", "المساء", "الوقت",
  "شيء", "اشياء", "كل", "بعض", "غير", "دون", "بدون", "فقط", "ايضا", "جدا", "هنا", "هناك",
  "الان", "ثم", "او", "ام", "بل", "لا", "لم", "لن", "ما", "ماذا", "لماذا", "كيف", "متى", "اين",
  "هو", "هي", "هم", "هن", "انت", "انتم", "انا", "نحن", "لقد", "قد", "سوف", "عليه", "عليها",
  "فيها", "فيه", "منه", "منها", "اليها", "اليه", "له", "لها", "لهم", "بها", "به", "نفسه", "نفسها",
  "احد", "احدى", "جميع", "اكثر", "اقل", "اول", "اخر", "ثاني", "كبير", "صغير", "جديد", "قديم",
  "طويل", "قصير", "قليل", "كثير", "الامر", "الناس", "العالم", "الحياة", "الموت", "القلب", "العين",
  "اليد", "الوجه", "الصوت", "الطريق", "الباب", "الغرفه", "النافذه", "السماء", "الارض", "النار",
  "الماء", "الضوء", "الظلام", "الحق", "الحقيقه", "الفصل", "الجزء", "الصفحه", "الكتاب", "القارئ",
  "روايه", "قصه", "كلمه", "كلمات", "لحظه", "لحظات", "ساعه", "ساعات", "ايام", "سنوات", "مره",
  "طريقه", "شيئا", "احدا", "جميعا", "فجاه", "بسرعه", "ببطء", "بهدوء", "بصوت", "بشكل", "رغم"
]);

const SPEECH_AND_ACTION_VERBS = new Set([
  "قال", "قالت", "همس", "همست", "صرخ", "صرخت", "سال", "سالت", "اجاب", "اجابت", "رد", "ردت",
  "اضاف", "اضافت", "تابع", "تابعت", "اردف", "اردفت", "تمتم", "تمتمت", "هتف", "هتفت", "نادى",
  "نادت", "ابتسم", "ابتسمت", "ضحك", "ضحكت", "بكى", "بكت", "نظر", "نظرت", "التفت", "التفتت",
  "وقف", "وقفت", "جلس", "جلست", "دخل", "دخلت", "خرج", "خرجت", "مشى", "مشت", "ركض", "ركضت",
  "شعر", "شعرت", "فكر", "فكرت", "تذكر", "تذكرت", "ادرك", "ادركت", "علم", "علمت", "راى", "رات"
]);

const CHARACTER_TITLES = new Set([
  "الشيخ", "الملك", "الامير", "الاميره", "السلطان", "القائد", "الضابط", "الدكتور", "الاستاذ",
  "السيد", "السيده", "العم", "الخال", "الجد", "الجده", "المعلم", "الوزير", "الحكيم", "الكابتن",
  "ابو", "ام", "ابن", "بنت"
]);

const PLACE_PREFIXES = new Set([
  "مدينه", "قريه", "بلده", "مملكه", "ارض", "جزيره", "قصر", "قلعه", "حصن", "برج", "جبل",
  "جبال", "وادي", "صحراء", "بحر", "نهر", "غابه", "شارع", "حي", "سوق", "ميناء", "مطار",
  "معبد", "مسجد", "كنيسه", "مدرسه", "جامعه", "مكتبه", "مستشفى", "سجن", "محطه", "مقهى", "فندق",
  "دار", "بيت", "منزل", "قاعه", "ميدان", "ساحه"
]);

function isCandidateArabicToken(word) {
  const clean = String(word || "").replace(/^[^\u0600-\u06FF]+|[^\u0600-\u06FF]+$/g, "");
  if (clean.length < 3 || clean.length > 22) return "";
  const norm = normalizeArabic(clean);
  if (!norm || norm.length < 3 || ARABIC_STOP_WORDS.has(norm)) return "";
  if (SPEECH_AND_ACTION_VERBS.has(norm)) return "";
  return clean;
}

export function buildSpoilerFreeRadar(pagesTextList, currentPage) {
  const safeLimit = Math.min(pagesTextList.length, Math.max(1, Number(currentPage || 1)));
  const charMap = new Map();
  const placeMap = new Map();

  const registerHit = (map, displayName, pageNum, snippet) => {
    const key = normalizeArabic(displayName);
    if (!key || key.length < 3 || ARABIC_STOP_WORDS.has(key)) return;
    const prev = map.get(key);
    if (prev) {
      prev.count += 1;
      prev.lastPage = Math.max(prev.lastPage, pageNum);
      if (displayName.length > prev.name.length && displayName.includes(" ")) {
        prev.name = displayName;
      }
    } else {
      map.set(key, {
        key,
        name: displayName,
        count: 1,
        firstPage: pageNum,
        lastPage: pageNum,
        snippet
      });
    }
  };

  for (let i = 0; i < safeLimit; i++) {
    const pageNum = i + 1;
    const raw = cleanArabicPresentationText(pagesTextList[i] || "");
    if (!raw) continue;

    const words = raw.split(/\s+/);
    for (let w = 0; w < words.length; w++) {
      const rawWord = words[w];
      const cleanCurr = rawWord.replace(/^[^\u0600-\u06FF]+|[^\u0600-\u06FF]+$/g, "");
      const normCurr = normalizeArabic(cleanCurr);
      if (!normCurr) continue;

      const ctxSnippet = words.slice(Math.max(0, w - 3), Math.min(words.length, w + 7)).join(" ");

      // 1) كشف الشخصيات بعد أفعال القول والحركة
      if (SPEECH_AND_ACTION_VERBS.has(normCurr) && w + 1 < words.length) {
        const nextWord = isCandidateArabicToken(words[w + 1]);
        if (nextWord) {
          const nextNorm = normalizeArabic(nextWord);
          if (CHARACTER_TITLES.has(nextNorm) && w + 2 < words.length) {
            const titledName = isCandidateArabicToken(words[w + 2]);
            if (titledName) {
              registerHit(charMap, `${nextWord} ${titledName}`, pageNum, ctxSnippet);
              continue;
            }
          }
          // استبعاد الكلمات المعرّفة العامة غالباً بعد الأفعال ما لم تكن لقباً
          if (!nextNorm.startsWith("ال") || CHARACTER_TITLES.has(nextNorm)) {
            registerHit(charMap, nextWord, pageNum, ctxSnippet);
          }
        }
      }

      // 2) كشف الشخصيات المسبوقة بلقب صريح
      if (CHARACTER_TITLES.has(normCurr) && w + 1 < words.length) {
        const nextName = isCandidateArabicToken(words[w + 1]);
        if (nextName && !PLACE_PREFIXES.has(normalizeArabic(nextName))) {
          registerHit(charMap, `${cleanCurr} ${nextName}`, pageNum, ctxSnippet);
        }
      }

      // 3) كشف الأماكن المسبوقة بدالّ مكاني صريح (مدينة كذا، قلعة كذا، وادي كذا...)
      if (PLACE_PREFIXES.has(normCurr) && w + 1 < words.length) {
        const placeName = isCandidateArabicToken(words[w + 1]);
        if (placeName) {
          registerHit(placeMap, `${cleanCurr} ${placeName}`, pageNum, ctxSnippet);
        }
      }
    }
  }

  // تعزيز عداد التكرار الكلي للأسماء المكتشفة في الصفحات 1..currentPage
  const scannedNormPages = [];
  for (let i = 0; i < safeLimit; i++) {
    scannedNormPages.push(normalizeArabic(cleanArabicPresentationText(pagesTextList[i] || "")));
  }

  const finalize = (map, maxItems = 18) => {
    const entries = Array.from(map.values());
    entries.forEach((entry) => {
      let total = 0;
      for (let i = 0; i < scannedNormPages.length; i++) {
        const occ = countNormalizedOccurrences(scannedNormPages[i], entry.key);
        if (occ > 0) {
          total += occ;
          entry.lastPage = Math.max(entry.lastPage, i + 1);
        }
      }
      entry.count = Math.max(entry.count, total);
    });
    return entries
      .filter((e) => e.count >= 2 || safeLimit <= 8)
      .sort((a, b) => b.count - a.count)
      .slice(0, maxItems);
  };

  return {
    scannedUpToPage: safeLimit,
    characters: finalize(charMap, 20),
    places: finalize(placeMap, 16)
  };
}

/* ============================================================================
 * 4. المعجم العربي السريع والبحث الدلالي للكلمة المحددة
 * ========================================================================== */

function stripArabicClitics(word) {
  let clean = cleanArabicPresentationText(word)
    .replace(/[^\u0600-\u06FF]/g, "")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "");
  if (clean.length > 4 && /^(وال|فال|بال|كال|لل)/.test(clean)) {
    clean = clean.replace(/^(وال|فال|بال|كال|لل)/, "");
  } else if (clean.length > 4 && /^ال/.test(clean)) {
    clean = clean.slice(2);
  } else if (clean.length > 3 && /^[وفبكل]/.test(clean)) {
    clean = clean.slice(1);
  }
  return clean;
}

export async function lookupArabicWord(rawWord, pagesTextList = [], currentPage = 1) {
  const cleaned = cleanArabicPresentationText(rawWord).split(/\s+/)[0] || "";
  const bare = cleaned.replace(/[^\u0600-\u06FFa-zA-Z0-9-]/g, "");
  const lemma = stripArabicClitics(bare) || bare;

  // 1) مواضع ورود الكلمة داخل الكتاب حتى الصفحة الحالية (بلا حرق)
  const limitedPages = pagesTextList.slice(0, Math.max(1, currentPage));
  const inBookHits = searchBookPages(limitedPages, lemma, { maxResults: 12 });

  // 2) جلب المعنى الفعلي من ويكاموس العربي / ويكيبيديا العربية (بيانات حقيقية 100%)
  let definition = "";
  let sourceLabel = "";
  let externalUrl = `https://www.almaany.com/ar/dict/ar-ar/${encodeURIComponent(lemma)}/`;

  const candidates = Array.from(new Set([bare, lemma].filter((x) => x && x.length >= 2)));

  for (const term of candidates) {
    try {
      const wiktUrl =
        `https://ar.wiktionary.org/w/api.php?action=query&prop=extracts&explaintext=1&exchars=520&redirects=1&format=json&origin=*&titles=${encodeURIComponent(term)}`;
      const res = await fetch(wiktUrl, { signal: AbortSignal.timeout(8000) });
      if (res.ok) {
        const json = await res.json();
        const pages = json?.query?.pages || {};
        const firstPage = Object.values(pages)[0];
        if (firstPage && !("missing" in firstPage) && firstPage.extract) {
          definition = String(firstPage.extract).trim();
          sourceLabel = "ويكاموس العربي";
          break;
        }
      }
    } catch (_) {}
  }

  if (!definition) {
    for (const term of candidates) {
      try {
        const wikiUrl = `https://ar.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(term)}`;
        const res = await fetch(wikiUrl, { signal: AbortSignal.timeout(8000) });
        if (res.ok) {
          const json = await res.json();
          if (json?.extract && json.type !== "disambiguation") {
            definition = String(json.extract).trim();
            sourceLabel = "الموسوعة العربية";
            break;
          }
        }
      } catch (_) {}
    }
  }

  return {
    word: bare || cleaned,
    lemma,
    definition,
    sourceLabel,
    externalUrl,
    inBookHits
  };
}

/* ============================================================================
 * 5. استوديو بطاقات الاقتباس الفنية (Canvas PNG عالي الدقة بهوية صفقات كتابية)
 * ========================================================================== */

export const QUOTE_CARD_THEMES = [
  {
    id: "paper",
    label: "ورق دافئ",
    bgTop: "#FAF7F5",
    bgBottom: "#F1E8DF",
    accent: "#9E1B32",
    text: "#1F1918",
    muted: "#6B5E5B",
    border: "rgba(198, 40, 40, 0.22)"
  },
  {
    id: "crimson",
    label: "قرمزي ملكي",
    bgTop: "#A71E1E",
    bgBottom: "#681111",
    accent: "#F3D39C",
    text: "#FFFFFF",
    muted: "rgba(255, 255, 255, 0.78)",
    border: "rgba(243, 211, 156, 0.34)"
  },
  {
    id: "sepia",
    label: "مخطوطة سيبيا",
    bgTop: "#F3E8D4",
    bgBottom: "#E5D3B3",
    accent: "#8E3B2E",
    text: "#2F2114",
    muted: "#6E563F",
    border: "rgba(142, 59, 46, 0.25)"
  },
  {
    id: "obsidian",
    label: "ليلي فاخر",
    bgTop: "#1A1616",
    bgBottom: "#090808",
    accent: "#E05252",
    text: "#F5F1EB",
    muted: "#A69B94",
    border: "rgba(224, 82, 82, 0.3)"
  }
];

function wrapRtlLines(ctx, text, maxWidth, maxLines = 12) {
  const paragraphs = String(text || "").split(/\n+/);
  const lines = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    let current = "";

    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = word;
        if (lines.length >= maxLines) break;
      } else {
        current = test;
      }
    }

    if (current && lines.length < maxLines) {
      lines.push(current);
    }
    if (lines.length >= maxLines) break;
  }

  return lines;
}

export async function renderQuoteCardToBlob({
  quoteText,
  bookTitle = "",
  authorName = "",
  themeId = "paper",
  aspect = "portrait" // portrait (1080x1350) | square (1080x1080)
}) {
  const theme = QUOTE_CARD_THEMES.find((t) => t.id === themeId) || QUOTE_CARD_THEMES[0];
  const width = 1080;
  const height = aspect === "square" ? 1080 : 1350;

  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready.catch(() => {});
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  // خلفية متدرجة ناعمة
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, theme.bgTop);
  grad.addColorStop(1, theme.bgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // نقش هندسي خفيف جداً بالخلفية
  ctx.save();
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 1.2;
  ctx.globalAlpha = 0.35;
  const step = 120;
  for (let x = 0; x < width + step; x += step) {
    for (let y = 0; y < height + step; y += step) {
      ctx.beginPath();
      ctx.moveTo(x, y - 34);
      ctx.lineTo(x + 34, y);
      ctx.lineTo(x, y + 34);
      ctx.lineTo(x - 34, y);
      ctx.closePath();
      ctx.stroke();
    }
  }
  ctx.restore();

  // إطار داخلي أنيق
  const pad = 74;
  ctx.save();
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.roundRect(pad, pad, width - pad * 2, height - pad * 2, 36);
  ctx.stroke();
  ctx.restore();

  // علامة اقتباس زخرفية علوية
  ctx.save();
  ctx.fillStyle = theme.accent;
  ctx.font = '700 130px "Amiri", serif';
  ctx.textAlign = "right";
  ctx.textBaseline = "top";
  ctx.fillText("«", width - pad - 54, pad + 38);
  ctx.restore();

  // نص الاقتباس العربي المتصل والموزون
  const cleanQuote = cleanArabicPresentationText(quoteText).slice(0, 420);
  const fontSize = cleanQuote.length > 260 ? 38 : cleanQuote.length > 140 ? 46 : 54;
  const lineHeight = Math.round(fontSize * 1.72);
  const maxTextWidth = width - (pad + 78) * 2;

  ctx.save();
  ctx.direction = "rtl";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = theme.text;
  ctx.font = `700 ${fontSize}px "Amiri", "IBM Plex Sans Arabic", serif`;

  const lines = wrapRtlLines(ctx, cleanQuote, maxTextWidth, 10);
  const totalTextHeight = lines.length * lineHeight;
  let startY = Math.round(height * 0.48 - totalTextHeight / 2);

  lines.forEach((line, idx) => {
    ctx.fillText(line, width / 2, startY + idx * lineHeight);
  });
  ctx.restore();

  // فاصل قرمزي رقيق
  const dividerY = height - pad - 210;
  ctx.save();
  ctx.fillStyle = theme.accent;
  ctx.beginPath();
  ctx.roundRect(width / 2 - 55, dividerY, 110, 5, 3);
  ctx.fill();
  ctx.restore();

  // اسم الكتاب والمؤلف
  ctx.save();
  ctx.direction = "rtl";
  ctx.textAlign = "center";
  ctx.fillStyle = theme.text;
  ctx.font = '700 34px "Tajawal", "IBM Plex Sans Arabic", sans-serif';
  ctx.fillText(bookTitle || "من مكتبتي", width / 2, dividerY + 56);

  if (authorName) {
    ctx.fillStyle = theme.muted;
    ctx.font = '500 26px "IBM Plex Sans Arabic", sans-serif';
    ctx.fillText(authorName, width / 2, dividerY + 102);
  }

  // توقيع المنصة الأنيق أسفل البطاقة
  ctx.fillStyle = theme.accent;
  ctx.font = '700 22px "Tajawal", "IBM Plex Sans Arabic", sans-serif';
  ctx.fillText("SAAD — دار صفقات كتابية", width / 2, height - pad - 44);
  ctx.restore();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png", 0.96));
  return { canvas, blob, dataUrl: canvas.toDataURL("image/png") };
}

export async function shareOrDownloadQuoteCard({ quoteText, bookTitle, authorName, themeId, aspect }) {
  const { blob } = await renderQuoteCardToBlob({ quoteText, bookTitle, authorName, themeId, aspect });
  if (!blob) throw new Error("تعذر إنشاء بطاقة الاقتباس.");
  const file = new File([blob], `saad_quote_${Date.now()}.png`, { type: "image/png" });
  return ShareBridge.shareFile({
    file,
    title: bookTitle ? `اقتباس من «${bookTitle}»` : "اقتباس من SAAD",
    text: `«${quoteText.slice(0, 140)}» — ${bookTitle}`
  });
}

/* ============================================================================
 * 6. عدسة التركيز الضبابية القابلة للتحكم بالموضع والارتفاع
 * ========================================================================== */

export class FocusLensController {
  constructor(rootEl) {
    this.rootEl = rootEl;
    this.active = false;
    this.centerY = Math.round(window.innerHeight * 0.46);
    this.bandHeight = 148;
    this.topMask = null;
    this.bottomMask = null;
    this.frameEl = null;
    this.handleEl = null;
    this.dragging = false;
  }

  mountElements() {
    if (this.topMask) return;
    this.topMask = document.createElement("div");
    this.topMask.className = "reader-focus-mask hidden";

    this.bottomMask = document.createElement("div");
    this.bottomMask.className = "reader-focus-mask hidden";

    this.frameEl = document.createElement("div");
    this.frameEl.className = "reader-focus-band-frame hidden";

    this.handleEl = document.createElement("button");
    this.handleEl.type = "button";
    this.handleEl.className = "reader-focus-handle hidden";
    this.handleEl.setAttribute("aria-label", "تحريك عدسة التركيز");
    this.handleEl.innerHTML = `<i data-lucide="grip-horizontal"></i><span>اسحب العدسة</span>`;

    this.rootEl.append(this.topMask, this.bottomMask, this.frameEl, this.handleEl);

    // سحب العدسة عمودياً بمرونة
    this.handleEl.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      this.dragging = true;
      this.handleEl.setPointerCapture?.(e.pointerId);
    });

    this.handleEl.addEventListener("pointermove", (e) => {
      if (!this.dragging) return;
      this.centerY = Math.max(96, Math.min(window.innerHeight - 96, e.clientY));
      this.layout();
    });

    const stopDrag = () => {
      this.dragging = false;
    };
    this.handleEl.addEventListener("pointerup", stopDrag);
    this.handleEl.addEventListener("pointercancel", stopDrag);
  }

  layout() {
    if (!this.active || !this.topMask) return;
    const half = Math.round(this.bandHeight / 2);
    const topEnd = Math.max(0, this.centerY - half);
    const bottomStart = Math.min(window.innerHeight, this.centerY + half);

    this.topMask.style.top = "0px";
    this.topMask.style.height = `${topEnd}px`;

    this.bottomMask.style.top = `${bottomStart}px`;
    this.bottomMask.style.height = `${Math.max(0, window.innerHeight - bottomStart)}px`;

    this.frameEl.style.top = `${topEnd}px`;
    this.frameEl.style.height = `${Math.max(40, bottomStart - topEnd)}px`;

    this.handleEl.style.top = `${Math.max(16, topEnd - 34)}px`;
  }

  setBandHeight(px) {
    this.bandHeight = Math.max(76, Math.min(340, Number(px || 148)));
    this.layout();
  }

  toggle(forceState = null) {
    this.mountElements();
    this.active = forceState === null ? !this.active : Boolean(forceState);
    [this.topMask, this.bottomMask, this.frameEl, this.handleEl].forEach((el) => {
      el?.classList.toggle("hidden", !this.active);
    });
    if (this.active) {
      haptic("light");
      this.layout();
    }
    return this.active;
  }

  destroy() {
    this.active = false;
    [this.topMask, this.bottomMask, this.frameEl, this.handleEl].forEach((el) => el?.remove());
    this.topMask = null;
    this.bottomMask = null;
    this.frameEl = null;
    this.handleEl = null;
  }
}

/* ============================================================================
 * 7. القراءة الحرة بدون لمس (تمرير عمودي هادئ أو تقليب تلقائي معاير)
 * ========================================================================== */

export class HandsFreeController {
  constructor({ getViewport, getMode, onNextPage, onStop }) {
    this.getViewport = getViewport;
    this.getMode = getMode;
    this.onNextPage = onNextPage;
    this.onStop = onStop;

    this.active = false;
    this.paused = false;
    this.speedLevel = 3; // من 1 (بطيء جداً) إلى 10 (سريع)
    this.rafId = null;
    this.pageIntervalId = null;
    this.lastFrameTs = 0;
  }

  getPixelsPerSecond() {
    // 14 إلى 104 بكسل في الثانية بتدرج ناعم مريح للعين
    return 14 + (this.speedLevel - 1) * 10;
  }

  getPageFlipSeconds() {
    // في الوضع الأفقي: من 36 ثانية إلى 8 ثوانٍ حسب السرعة المختارة
    return Math.max(8, Math.round(39 - this.speedLevel * 3.1));
  }

  start(speedLevel = this.speedLevel) {
    this.stop(false);
    this.speedLevel = Math.max(1, Math.min(10, Number(speedLevel || 3)));
    this.active = true;
    this.paused = false;
    this.lastFrameTs = performance.now();
    haptic("light");

    if (this.getMode() === "horizontal") {
      this.scheduleHorizontalFlip();
    } else {
      this.rafId = requestAnimationFrame((ts) => this.stepVertical(ts));
    }
  }

  stepVertical(ts) {
    if (!this.active) return;
    const dt = Math.min(0.1, (ts - this.lastFrameTs) / 1000);
    this.lastFrameTs = ts;

    if (!this.paused) {
      const vp = this.getViewport();
      if (vp) {
        const prevTop = vp.scrollTop;
        vp.scrollTop += this.getPixelsPerSecond() * dt;
        const reachedBottom = vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 4;
        if (reachedBottom && Math.abs(vp.scrollTop - prevTop) < 0.1) {
          this.stop(true);
          return;
        }
      }
    }

    this.rafId = requestAnimationFrame((nextTs) => this.stepVertical(nextTs));
  }

  scheduleHorizontalFlip() {
    clearInterval(this.pageIntervalId);
    this.pageIntervalId = setInterval(() => {
      if (!this.active || this.paused) return;
      const moved = this.onNextPage?.();
      if (moved === false) {
        this.stop(true);
      }
    }, this.getPageFlipSeconds() * 1000);
  }

  setSpeed(nextLevel) {
    this.speedLevel = Math.max(1, Math.min(10, Number(nextLevel || 3)));
    if (this.active && this.getMode() === "horizontal") {
      this.scheduleHorizontalFlip();
    }
    return this.speedLevel;
  }

  togglePause() {
    if (!this.active) return false;
    this.paused = !this.paused;
    this.lastFrameTs = performance.now();
    return this.paused;
  }

  stop(notify = true) {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.pageIntervalId) clearInterval(this.pageIntervalId);
    this.rafId = null;
    this.pageIntervalId = null;
    const wasActive = this.active;
    this.active = false;
    this.paused = false;
    if (notify && wasActive && typeof this.onStop === "function") {
      this.onStop();
    }
  }
}

/* ============================================================================
 * 8. كبسولة العودة السريعة («وين وقفت؟») وحاسبة الوقت المتبقي
 * ========================================================================== */

export function formatRemainingReadingTime(pagesLeft, avgSecondsPerPage = 75) {
  const left = Math.max(0, Number(pagesLeft || 0));
  if (left === 0) return "آخر صفحة";
  const totalMin = Math.max(1, Math.round((left * avgSecondsPerPage) / 60));
  if (totalMin < 60) return `متبقي نحو ${totalMin} د`;
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `متبقي ${hrs} س و ${mins} د` : `متبقي ${hrs} ساعة`;
}

export function buildWelcomeBackData({ prevProgress, lastNoteOrHighlight, currentPageText }) {
  if (!prevProgress || Number(prevProgress.page || 0) <= 1) return null;
  const elapsedMin = prevProgress.updatedAtMs ? (Date.now() - Number(prevProgress.updatedAtMs)) / 60000 : 0;
  // تظهر الكبسولة عند العودة بعد انقطاع فعلي (أكثر من 15 دقيقة) أو وجود ملاحظة محفوظة
  if (elapsedMin < 15 && !lastNoteOrHighlight) return null;

  const pageExcerpt = cleanArabicPresentationText(currentPageText || "").slice(0, 155);
  return {
    page: Number(prevProgress.page || 1),
    percent: Math.round(Number(prevProgress.percent || 0)),
    chapterTitle: prevProgress.chapterTitle || "",
    memoryText: lastNoteOrHighlight?.note || lastNoteOrHighlight?.text || pageExcerpt || ""
  };
}
