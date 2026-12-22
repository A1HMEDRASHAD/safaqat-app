/* ============================================================================
 * محرك بحث محلي نقي (قابل للاختبار): تطبيع عربي + مطابقة رموز متعددة
 * + تسامح إملائي محدود + ترتيب بالأهمية، وعمليات «البحث الأخير».
 * ========================================================================== */

export function normalizeSearchText(text) {
  return String(text || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[^؀-ۿa-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function editDistance(a, b, maxDist) {
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = cur[0];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > maxDist) return maxDist + 1;
    prev = cur;
  }
  return prev[b.length];
}

function isSubsequence(needle, hay) {
  let i = 0;
  for (const ch of hay) {
    if (ch === needle[i]) i += 1;
    if (i === needle.length) return true;
  }
  return needle.length === 0;
}

/**
 * درجة مطابقة رمز واحد داخل حقل مطبّع. 0 = لا مطابقة.
 * exact/prefix أعلى، ثم الاحتواء، ثم التسامح الإملائي (رمز طويل فقط
 * حتى لا تنفجر النتائج الكاذبة في الرموز القصيرة).
 */
const stripDefiniteArticle = (w) => (w.length > 4 && w.startsWith("ال") ? w.slice(2) : w);

export function tokenFieldScore(token, normalizedField) {
  if (!token || !normalizedField) return 0;
  const words = normalizedField.split(" ").filter(Boolean);
  // «التاريخ» و«تاريخ» يجب أن يتطابقا: نقارن أيضاً بعد نزع «ال» التعريف
  const tokenVariants = [...new Set([token, stripDefiniteArticle(token)])];
  let best = 0;
  for (const rawWord of words) {
   for (const word of [...new Set([rawWord, stripDefiniteArticle(rawWord)])]) {
    for (const token of tokenVariants) {
    if (word === token) return 100;
    if (word.startsWith(token)) best = Math.max(best, 72);
    else if (token.length >= 3 && word.includes(token)) best = Math.max(best, 48);
    else if (token.length >= 4) {
      const maxDist = token.length >= 8 ? 2 : 1;
      if (editDistance(token, word, maxDist) <= maxDist) best = Math.max(best, 30);
      else if (isSubsequence(token, word)) best = Math.max(best, 14);
    }
    }
   }
  }
  if (best === 0 && normalizedField.includes(token)) best = 40;
  return best;
}

/**
 * items: [{ title, subtitle?, keywords?, popularity? , ... }]
 * كل رمز يجب أن يطابق حقلاً ما (AND)، والعنوان أثقل من الوصف،
 * والشعبية كاسر تعادل صغير فقط لا يطغى على الصلة.
 */
export function rankSearchItems(items, rawQuery, { limit = 20 } = {}) {
  const normQ = normalizeSearchText(rawQuery);
  const tokens = normQ.split(" ").filter(Boolean);
  if (tokens.length === 0 || !Array.isArray(items)) return [];

  const scored = [];
  const partial = [];
  for (const item of items) {
    const title = item._normTitle ?? normalizeSearchText(item.title);
    const subtitle = item._normSubtitle ?? normalizeSearchText(item.subtitle);
    const keywords = item._normKeywords ?? normalizeSearchText(item.keywords);
    let score = 0;
    let matchedTokens = 0;
    for (const token of tokens) {
      const best = Math.max(
        tokenFieldScore(token, title) * 3,
        tokenFieldScore(token, subtitle) * 1.6,
        tokenFieldScore(token, keywords)
      );
      if (best > 0) {
        matchedTokens += 1;
        score += best;
      }
    }
    if (matchedTokens === 0) continue;
    if (matchedTokens < tokens.length) {
      // بحث عميق: لا نتيجة كاملة؟ تُعرض أقرب النتائج الجزئية مرتبة بنسبة المطابقة
      partial.push({ item, score: (score * matchedTokens) / tokens.length });
      continue;
    }
    if (title === normQ) score += 400;
    else if (title.startsWith(normQ)) score += 160;
    else if (normQ.length >= 4 && title.includes(normQ)) score += 70;
    score += Math.min(24, Math.log10(1 + Math.max(0, Number(item.popularity || 0))) * 6);
    scored.push({ item, score });
  }
  const pool = scored.length ? scored : partial;
  return pool
    .sort((a, b) => b.score - a.score || String(a.item.title).localeCompare(String(b.item.title), "ar"))
    .slice(0, Math.max(1, limit));
}

export function addRecentSearch(list, rawQuery, { limit = 12, nowMs = Date.now() } = {}) {
  const query = String(rawQuery || "").trim().replace(/\s+/g, " ");
  if (normalizeSearchText(query).length < 2) return Array.isArray(list) ? [...list] : [];
  const key = normalizeSearchText(query);
  const rest = (Array.isArray(list) ? list : []).filter(
    (entry) => normalizeSearchText(entry?.query ?? entry) !== key
  );
  return [{ query, atMs: nowMs }, ...rest].slice(0, Math.max(1, limit));
}

export function normalizeRecentSearches(list, { limit = 12 } = {}) {
  const seen = new Set();
  const out = [];
  for (const entry of Array.isArray(list) ? list : []) {
    const query = String(entry?.query ?? entry ?? "").trim().replace(/\s+/g, " ");
    const key = normalizeSearchText(query);
    if (key.length < 2 || seen.has(key)) continue;
    seen.add(key);
    out.push({ query, atMs: Number(entry?.atMs || 0) });
    if (out.length >= limit) break;
  }
  return out;
}

/* اقتراحات فورية على نمط يوتيوب: إكمال كلمات وهاشتاقات بعد حرفين.
 * items: [{title, tags?, suggestions?, popularity?}] — يعيد [{text, kind:"term"|"tag"}] */
export function buildSmartSuggestions(items, rawQuery, { limit = 7 } = {}) {
  const q = normalizeSearchText(rawQuery);
  if (q.length < 2 || !Array.isArray(items)) return [];
  const stripAl = (w) => (w.length > 3 && w.startsWith("ال") ? w.slice(2) : w);
  const found = new Map();
  const add = (text, kind, base, popularity) => {
    const clean = String(text || "").trim().replace(/\s+/g, " ").replace(/^#\s*/, "");
    const norm = normalizeSearchText(clean);
    if (!clean || norm.length < 2 || norm === q) return;
    const key = `${kind}:${norm}`;
    const prev = found.get(key);
    const score = base + Math.min(18, Math.log10(1 + Math.max(0, Number(popularity || 0))) * 5) + (prev ? 4 : 0);
    if (!prev || score > prev.score) found.set(key, { text: clean, kind, score });
    else prev.score += 4;
  };
  const consider = (phrase, kind, popularity) => {
    const clean = String(phrase || "").trim().replace(/\s+/g, " ");
    if (!clean) return;
    const norm = normalizeSearchText(clean);
    if (!norm) return;
    if (norm.startsWith(q)) { add(clean, kind, 100, popularity); return; }
    if (norm.includes(` ${q}`)) { add(clean, kind, 74, popularity); return; }
    // إكمال من كلمة مطابقة داخل العنوان: «ظلا» ← «الظلام» من «معركة الظلام»
    const words = clean.split(" ");
    const normWords = norm.split(" ");
    const lastTok = q.split(" ").pop();
    for (let i = 0; i < normWords.length; i++) {
      const w = normWords[i];
      if (w.startsWith(lastTok) || stripAl(w).startsWith(lastTok) || w.startsWith(stripAl(lastTok))) {
        add(words.slice(i).join(" "), kind, i === 0 ? 92 : 66, popularity);
        return;
      }
    }
  };
  for (const item of items) {
    const pop = item.popularity;
    for (const tag of item.tags || []) consider(tag, "tag", pop);
    for (const phrase of item.suggestions || []) consider(phrase, "term", pop);
    consider(item.title, "term", pop);
  }
  const all = [...found.values()].sort((a, b) => b.score - a.score || a.text.length - b.text.length);
  const tags = all.filter((s) => s.kind === "tag").slice(0, 3);
  const terms = all.filter((s) => s.kind !== "tag");
  const out = [];
  // امزج: إكمالات أولاً مع ضمان ظهور الهاشتاقات المطابقة
  for (const s of terms) { if (out.length < Math.max(1, limit - tags.length)) out.push(s); }
  for (const s of tags) out.push(s);
  for (const s of terms) { if (out.length >= limit) break; if (!out.includes(s)) out.push(s); }
  return out.slice(0, limit).map(({ text, kind }) => ({ text, kind }));
}

/* فهم نية البحث العميق: «بودكاست فنجان»، «كتب تاريخ مجانية»،
   «حلقات اليوم»، «ملفاتي أوفلاين» — يستخرج النوع والفلاتر من كلام
   المستخدم ويبقي موضوع البحث نظيفاً، مع مرادفات عربية/إنجليزية/تركية. */
const INTENT_TYPES = [
  ["podcast", ["بودكاست", "برنامج صوتي", "برامج صوتية", "podcast", "podcasts"]],
  ["episode", ["حلقة", "حلقات", "episode", "episodes", "bolum", "bölüm"]],
  ["author", ["كاتب", "كاتبة", "مؤلف", "مؤلفة", "author", "yazar"]],
  ["local", ["ملفي", "ملفاتي", "مستنداتي", "local file", "my files"]],
  ["book", ["كتاب", "كتب", "رواية", "روايات", "book", "books", "novel", "kitap", "roman"]]
];
const INTENT_STOP = new Set(["ابحث", "عن", "في", "من", "اريد", "أريد", "اعرض", "show", "find", "search", "for", "the", "a"]);
export function parseSearchIntent(rawQuery) {
  const original = String(rawQuery || "").trim();
  let norm = ` ${normalizeSearchText(original)} `;
  const intent = { query: original, type: null, freeOnly: false, offlineOnly: false, time: null, understood: [] };
  const consume = (phrase, apply, label) => {
    const p = normalizeSearchText(phrase);
    if (p && norm.includes(` ${p} `)) {
      norm = norm.replace(` ${p} `, " ");
      apply(); intent.understood.push(label);
      return true;
    }
    return false;
  };
  for (const [type, words] of INTENT_TYPES) {
    if (words.some((w) => consume(w, () => { intent.type = type; }, type))) break;
  }
  consume("مجاني", () => { intent.freeOnly = true; }, "free");
  consume("مجانية", () => { intent.freeOnly = true; }, "free");
  consume("free", () => { intent.freeOnly = true; }, "free");
  consume("اوفلاين", () => { intent.offlineOnly = true; }, "offline");
  consume("دون انترنت", () => { intent.offlineOnly = true; }, "offline");
  consume("محفوظة", () => { intent.offlineOnly = true; }, "offline");
  consume("offline", () => { intent.offlineOnly = true; }, "offline");
  consume("اليوم", () => { intent.time = "today"; }, "today");
  consume("هذا الاسبوع", () => { intent.time = "week"; }, "week");
  consume("هذا الشهر", () => { intent.time = "month"; }, "month");
  const rest = norm.split(" ").filter((w) => w && !INTENT_STOP.has(w));
  // لا نُفرغ البحث: إن كان كله نية («بودكاست» فقط) يبقى موضوعاً فارغاً
  // فيعرض القسم كاملاً بدل لا شيء.
  intent.query = rest.join(" ");
  intent.understood = [...new Set(intent.understood)];
  return intent;
}
