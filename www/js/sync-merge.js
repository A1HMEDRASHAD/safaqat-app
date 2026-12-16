/* ============================================================================
 * منطق دمج المزامنة اللحظية والاستحقاق الأوفلاين (نقي، قابل للاختبار)
 * القاعدة العامة: الأحدث زمنياً يفوز (LWW) لكل عنصر/حقل على حدة،
 * حتى لا يمسح جهازٌ تقدّمَ جهاز آخر لمجرد وصول لقطة أقدم.
 * ========================================================================== */

export const OFFLINE_REVERIFY_MS = {
  subscription: 7 * 24 * 60 * 60 * 1000,
  staff: 7 * 24 * 60 * 60 * 1000,
  freeOrAuthor: 30 * 24 * 60 * 60 * 1000
};

function stampOf(entry) {
  return Number(entry?.updatedAtMs || entry?.atMs || 0) || 0;
}

/**
 * دمج خريطة تقدم (قراءة/بودكاست) قادمة من لقطة Firestore مع المحلية.
 * - عنصر بعيد أحدث أو مساوٍ: يفوز.
 * - عنصر محلي أحدث من نظيره البعيد: يبقى (كتابة لم تصل/سباق أجهزة).
 * - عنصر محلي غائب بعيداً: يبقى فقط إن كان حديثاً جداً (كتابة معلّقة
 *   لم تظهر في اللقطة بعد)، وإلا فغيابه حذفٌ من جهاز آخر فيُحذف.
 */
export function mergeProgressMap(localMap, remoteMap, { nowMs = Date.now(), pendingGraceMs = 15000 } = {}) {
  const local = localMap && typeof localMap === "object" ? localMap : {};
  const remote = remoteMap && typeof remoteMap === "object" ? remoteMap : {};
  const next = {};
  let changed = false;

  for (const [id, remoteEntry] of Object.entries(remote)) {
    const localEntry = local[id];
    if (localEntry && stampOf(localEntry) > stampOf(remoteEntry)) {
      next[id] = localEntry;
    } else {
      next[id] = remoteEntry;
      if (!localEntry || stampOf(localEntry) !== stampOf(remoteEntry)) changed = true;
    }
  }
  for (const [id, localEntry] of Object.entries(local)) {
    if (Object.prototype.hasOwnProperty.call(remote, id)) continue;
    if (nowMs - stampOf(localEntry) <= pendingGraceMs) {
      next[id] = localEntry;
    } else {
      changed = true; // حُذف من جهاز آخر
    }
  }
  if (Object.keys(next).length !== Object.keys(local).length) changed = true;
  return { next, changed };
}

/** هل يجب تطبيق حقل قادم من لقطة (مفضلة/إعدادات/بحث أخير...)؟ */
export function shouldApplyRemoteField(localStampMs, remoteStampMs) {
  const local = Number(localStampMs || 0);
  const remote = Number(remoteStampMs || 0);
  // بلا طابع بعيد (بيانات قديمة): طبّق فقط إن لم نكتب محلياً قط.
  if (!remote) return local === 0;
  return remote > local;
}

/**
 * موعد إعادة فحص استحقاق نسخة أوفلاين.
 * الاشتراك المنتهي بتاريخ معلوم يقطع الموعد عند انتهائه، ولا تتجاوز
 * أي نسخة مدة إعادة الفحص الخاصة بنوع الاستحقاق.
 */
export function computeOfflineVerifyByMs({
  basis = "subscription",
  verifiedAtMs = Date.now(),
  subscriptionExpiresAtMs = 0
} = {}) {
  const windowMs = OFFLINE_REVERIFY_MS[basis] ?? OFFLINE_REVERIFY_MS.subscription;
  let verifyBy = Number(verifiedAtMs || Date.now()) + windowMs;
  const exp = Number(subscriptionExpiresAtMs || 0);
  if (basis === "subscription" && exp > 0) verifyBy = Math.min(verifyBy, exp);
  return verifyBy;
}

/**
 * قرار فتح نسخة أوفلاين:
 * - online: يجب إعادة الفحص حياً دائماً قبل الفتح.
 * - offline: تُفتح فقط قبل موعد إعادة الفحص وبنفس الحساب المالك؛
 *   السجلات القديمة بلا بيانات استحقاق تُقفل حتى أول اتصال (فشل مغلق).
 */
export function decideOfflineAccess(record, { online = false, nowMs = Date.now(), currentUid = "" } = {}) {
  if (!record) return { action: "missing" };
  if (online) return { action: "reverify-online" };
  const ent = record.entitlement;
  if (!ent || !Number(ent.verifyByMs)) return { action: "locked-unverified" };
  if (ent.ownerUid && currentUid && ent.ownerUid !== currentUid) return { action: "locked-owner" };
  if (ent.ownerUid && !currentUid) return { action: "locked-owner" };
  if (nowMs >= Number(ent.verifyByMs)) return { action: "locked-expired" };
  return { action: "allow-offline", verifyByMs: Number(ent.verifyByMs) };
}
