/*
 * ============================================================
 *  تهيئة صفحة تطبيق «صاد» التعريفية — موضع واحد فقط
 * ============================================================
 *  قرار أحمد لاحقاً: تحميل APK مباشر أم Google Play.
 *  عند القرار غيّر القيم التالية فقط، دون لمس بقية الصفحة:
 *
 *    mode: "pending"  -> الزر معطّل بنص «التحميل قريباً» (الحالة الحالية)
 *    mode: "apk"      -> ضع رابط ملف APK المباشر في url
 *    mode: "play"     -> ضع رابط صفحة التطبيق على Google Play في url
 *
 *  مثال Play: https://play.google.com/store/apps/details?id=com.safaqatkitabiya.saad
 * ============================================================
 */
window.SAAD_LANDING_CONFIG = {
  download: {
    mode: "apk",
    url: "https://safaqat-bridge.a1hmedrashad.workers.dev/public/apk/SAAD-v1.0.0.apk",
    versionLabel: "v1.0.0"
  },
  links: {
    store: "https://safaqatkitabiya.com/",
    // التعاقدات داخل قسم الفعاليات بالمتجر والمؤلفون قسم بالمتجر؛
    // تُحدَّث الروابط هنا فقط متى صارت لهما مسارات عميقة ثابتة.
    contracts: "https://safaqatkitabiya.com/",
    authors: "https://safaqatkitabiya.com/",
    subscriptions: "https://safaqatkitabiya.com/",
    privacy: "https://safaqatkitabiya.com/privacy.html",
    deleteAccount: "https://safaqatkitabiya.com/delete-account.html",
    email: "info@safaqatkitabiya.com"
  }
};
