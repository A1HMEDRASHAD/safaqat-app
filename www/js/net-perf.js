/* أداء الشبكة الضعيفة: ملف اتصال تكيّفي + إعادة محاولة بتراجع أسي
 * يقرأ navigator.connection إن توفّر، ويفترض شبكة متوسطة عند غيابه.
 * دوال نقية قابلة للاختبار (تُمرَّر بيانات الاتصال صراحة في الاختبارات). */

export function connectionProfile(conn) {
  const c =
    conn ??
    (typeof navigator !== "undefined"
      ? navigator.connection || navigator.mozConnection || navigator.webkitConnection
      : null);
  const eff = String(c?.effectiveType || "").toLowerCase();
  const saveData = Boolean(c?.saveData);
  const downlink = Number(c?.downlink || 0); // Mbps تقريبي
  let tier = "fast";
  if (saveData || eff === "slow-2g" || eff === "2g" || (downlink > 0 && downlink < 0.4)) tier = "slow";
  else if (eff === "3g" || (downlink > 0 && downlink < 1.5)) tier = "medium";
  return { tier, effectiveType: eff, saveData, downlink };
}

/* حجم قطعة تحميل الكتاب: صغيرة على الضعيف حتى لا تضيع إعادة المحاولة،
 * وكبيرة على السريع لتقليل عدد الطلبات. */
export function bookChunkSize(tier) {
  if (tier === "slow") return 192 * 1024;
  if (tier === "medium") return 384 * 1024;
  return 768 * 1024;
}

/* توازي القطع: طلب واحد على الضعيف (لا نخنق الرابط)، وثلاثة على السريع. */
export function bookChunkConcurrency(tier) {
  if (tier === "slow") return 1;
  if (tier === "medium") return 2;
  return 3;
}

/* قطعة بث PDF للقارئ: أولوية لسرعة فتح الصفحة الحالية على الضعيف. */
export function readerRangeChunkSize(tier) {
  if (tier === "slow") return 65536;
  if (tier === "medium") return 131072;
  return 262144;
}

export function retryDelayMs(attempt, rand = Math.random) {
  const base = Math.min(8000, 600 * 2 ** attempt);
  return Math.round(base * (0.75 + rand() * 0.5)); // اهتزاز عشوائي ضد التزامن
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* إعادة محاولة للأخطاء العابرة فقط (شبكة/5xx/429)؛ أخطاء الصلاحية لا تُعاد. */
export function isTransientError(err) {
  const status = Number(err?.status || 0);
  if (status === 429 || status >= 500) return true;
  if (status >= 400) return false;
  return true; // فشل شبكة بلا حالة
}

export async function withRetry(fn, { retries = 4, signal = null, onRetry = null } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (signal?.aborted) throw lastErr || new DOMException("Aborted", "AbortError");
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      if (err?.name === "AbortError" || !isTransientError(err) || attempt === retries) throw err;
      const delay = retryDelayMs(attempt);
      try { onRetry?.(attempt + 1, delay, err); } catch (_) {}
      await sleep(delay);
    }
  }
  throw lastErr;
}

/* كاش قطع محدود الحجم (LRU) لقطع بث الكتاب: إعادة الفتح/الرجوع لا يعيد الجلب. */
export class ByteChunkCache {
  constructor(maxBytes = 8 * 1024 * 1024) {
    this.maxBytes = maxBytes;
    this.map = new Map();
    this.bytes = 0;
  }
  get(key) {
    const v = this.map.get(key);
    if (!v) return null;
    this.map.delete(key);
    this.map.set(key, v); // الأحدث استخداماً
    return v;
  }
  set(key, value) {
    const size = value?.byteLength || 0;
    if (!size || size > this.maxBytes) return;
    const old = this.map.get(key);
    if (old) { this.bytes -= old.byteLength; this.map.delete(key); }
    this.map.set(key, value);
    this.bytes += size;
    while (this.bytes > this.maxBytes && this.map.size > 1) {
      const [k, v] = this.map.entries().next().value;
      this.map.delete(k);
      this.bytes -= v.byteLength;
    }
  }
  clear() { this.map.clear(); this.bytes = 0; }
}
