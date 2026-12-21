/* ============================================================================
 * عناوين الشحن المحفوظة سحابياً — منطق نقي مشترك الشكل بين المتجر وSAAD
 * التخزين: Firestore users/{uid}/addresses/{id} (خاص بالحساب؛ قواعد
 * Firestore تمنع أي حساب آخر، والكنترول يقرأ فقط بصلاحية orders.view).
 * الحقول: label, recipientName, phone, country, region, city, zoneId,
 *         detail, mapsUrl, lat, lng, notes, isDefault, createdAt, updatedAt
 * لا استيراد Firebase هنا حتى يبقى قابلاً للاختبار بـ node --test.
 * ========================================================================== */

export const MAX_ADDRESSES = 20;
export const ADDRESSES_COLLECTION = "addresses";

const CAPS = {
  label: 40, recipientName: 80, phone: 24, country: 80, region: 80,
  city: 80, zoneId: 80, detail: 400, mapsUrl: 500, notes: 300
};

const clean = (v, cap) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, cap);

/** رابط خرائط آمن: https فقط، وإلا يُسقط صامتاً (لا روابط javascript: أبداً). */
export function safeMapsUrl(v) {
  const s = clean(v, CAPS.mapsUrl);
  if (!s) return "";
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.href : "";
  } catch (_) {
    return "";
  }
}

/** تطبيع مدخل عنوان (نموذج أو وثيقة) إلى الشكل المحفوظ، بلا id/تواريخ. */
export function normalizeAddress(input = {}) {
  return {
    label: clean(input.label, CAPS.label),
    recipientName: clean(input.recipientName ?? input.name, CAPS.recipientName),
    phone: clean(input.phone, CAPS.phone),
    country: clean(input.country, CAPS.country),
    region: clean(input.region, CAPS.region),
    city: clean(input.city, CAPS.city),
    zoneId: clean(input.zoneId, CAPS.zoneId),
    detail: String(input.detail ?? input.address ?? "").trim().slice(0, CAPS.detail),
    mapsUrl: safeMapsUrl(input.mapsUrl) || coordsMapsUrl(input.lat, input.lng),
    lat: normalizeCoords(input.lat, input.lng)?.lat ?? null,
    lng: normalizeCoords(input.lat, input.lng)?.lng ?? null,
    notes: clean(input.notes, CAPS.notes),
    isDefault: input.isDefault === true
  };
}

/** هاتف صالح للتوصيل: 7–15 رقماً بعد تجريد الرموز (بادئة + مسموحة). */
export function isValidAddressPhone(phone) {
  const digits = String(phone ?? "").replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

/** أخطاء تحقق عربية جاهزة للعرض؛ مصفوفة فارغة = صالح للحفظ. */
export function validateAddress(input = {}) {
  const a = normalizeAddress(input);
  const errors = [];
  if (!a.recipientName) errors.push("اكتب اسم المستلم.");
  if (!isValidAddressPhone(a.phone)) errors.push("اكتب رقم جوال صحيحاً للمستلم.");
  if (!a.country && !a.region && !a.city) errors.push("اختر منطقة التوصيل (البلد/المحافظة/المدينة).");
  if (!a.detail) errors.push("اكتب العنوان التفصيلي (الحي، الشارع، أقرب معلم).");
  if (String(input.mapsUrl ?? "").trim() && !a.mapsUrl)
    errors.push("رابط الموقع لازم يكون رابط https صحيحاً، أو اتركه فارغاً.");
  return errors;
}

const createdMs = (a) => {
  const c = a?.createdAt;
  if (typeof c?.toMillis === "function") return c.toMillis();
  if (typeof c?.seconds === "number") return c.seconds * 1000;
  const n = Number(c);
  return Number.isFinite(n) ? n : 0;
};

/** ترتيب العرض: الافتراضي أولاً، ثم الأقدم فالأحدث (ثابت مهما اختلطت البيانات). */
export function sortAddresses(list = []) {
  return [...(Array.isArray(list) ? list : [])].sort((x, y) =>
    (y?.isDefault === true) - (x?.isDefault === true) ||
    createdMs(x) - createdMs(y) ||
    String(x?.id || "").localeCompare(String(y?.id || "")));
}

export function defaultAddress(list = []) {
  const sorted = sortAddresses(list);
  return sorted.find((a) => a?.isDefault === true) || sorted[0] || null;
}

/**
 * خطة تعيين افتراضي: معرّفات يجب إلغاء افتراضيتها في نفس الدفعة (batch)
 * حتى لا يوجد افتراضيان أبداً. يعيد [] إن كان هو الافتراضي الوحيد أصلاً.
 */
export function planDefaultChange(list = [], targetId) {
  return (Array.isArray(list) ? list : [])
    .filter((a) => a && a.id !== targetId && a.isDefault === true)
    .map((a) => a.id);
}

/**
 * خطة حذف: إن حُذف الافتراضي وبقيت عناوين، يُرقّى أقدم الباقي افتراضياً
 * في نفس الدفعة. يعيد { promoteId } أو { promoteId: null }.
 */
export function planDelete(list = [], targetId) {
  const items = Array.isArray(list) ? list : [];
  const target = items.find((a) => a?.id === targetId);
  if (!target || target.isDefault !== true) return { promoteId: null };
  const rest = sortAddresses(items.filter((a) => a && a.id !== targetId));
  return { promoteId: rest[0]?.id || null };
}

/** هل يقبل إضافة عنوان جديد (حد أعلى ضد الإساءة/التضخم). */
export function canAddAddress(list = []) {
  return (Array.isArray(list) ? list.length : 0) < MAX_ADDRESSES;
}

export function addressZoneLine(a = {}) {
  return [a.country, a.region, a.city].map((s) => String(s || "").trim()).filter(Boolean).join(" — ");
}

/** سطر كامل للعرض/الطلب: المنطقة + التفصيلي. */
export function addressFullLine(a = {}) {
  return [addressZoneLine(a), String(a.detail || "").trim()].filter(Boolean).join(" — ");
}

export function addressTitle(a = {}) {
  return String(a.label || "").trim() || String(a.recipientName || "").trim() || "عنوان محفوظ";
}

/** تحويل عنوان محفوظ إلى حقول نموذج إتمام الطلب في المتجر. */
export function addressToCheckout(a = {}) {
  const n = normalizeAddress(a);
  return {
    name: n.recipientName,
    phone: n.phone,
    detail: n.detail,
    mapsUrl: n.mapsUrl,
    lat: n.lat, lng: n.lng,
    selection: { country: n.country, region: n.region, city: n.city, zoneId: n.zoneId }
  };
}

/** إحداثيات صالحة فقط كزوج ضمن النطاق؛ غير ذلك null (لا إحداثيات مخترعة). */
export function normalizeCoords(lat, lng) {
  if (lat == null || lng == null || lat === "" || lng === "") return null;
  const la = Number(lat), ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return null;
  if (la < -90 || la > 90 || ln < -180 || ln > 180) return null;
  return { lat: Number(la.toFixed(6)), lng: Number(ln.toFixed(6)) };
}
export function coordsMapsUrl(lat, lng) {
  const c = normalizeCoords(lat, lng);
  return c ? `https://maps.google.com/?q=${c.lat},${c.lng}` : "";
}
export function geolocationErrorAr(err) {
  if (err?.code === 1) return "رفضت إذن الموقع؛ اسمح به من إعدادات الهاتف: التطبيقات، SAAD، الأذونات، الموقع، أو الصق رابط الخريطة يدوياً.";
  if (err?.code === 3) return "انتهت مهلة تحديد الموقع؛ تأكد من تشغيل GPS وحاول مجدداً أو الصق الرابط يدوياً.";
  return "تعذر تحديد موقعك الحالي؛ تأكد من تشغيل GPS وحاول مجدداً أو الصق الرابط يدوياً.";
}
/** تحديد الموقع الحالي — لا يُستدعى إلا بضغطة المستخدم (خصوصية). */
export function detectCurrentLocation(geolocation = globalThis.navigator?.geolocation) {
  return new Promise((resolve, reject) => {
    if (!geolocation?.getCurrentPosition) {
      reject(new Error("جهازك أو متصفحك لا يدعم تحديد الموقع؛ الصق رابط الخريطة يدوياً."));
      return;
    }
    geolocation.getCurrentPosition(
      (pos) => {
        const c = normalizeCoords(pos?.coords?.latitude, pos?.coords?.longitude);
        if (!c) reject(new Error(geolocationErrorAr()));
        else resolve({ ...c, mapsUrl: coordsMapsUrl(c.lat, c.lng),
          accuracy: Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null });
      },
      (err) => reject(new Error(geolocationErrorAr(err))),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });
}
