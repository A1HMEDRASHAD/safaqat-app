/* رابط مشاركة عميق موحد: https يفتح SAAD المثبت عبر App Links،
 * وإن لم يكن مثبتاً تصل صفحة الهبوط فتحاول intent ثم متجر التحميل. */
export const SAAD_APP_ORIGIN = "https://app.safaqatkitabiya.com";
export function saadShareUrl(route) {
  const clean = String(route || "").trim().replace(/^#?\/+/, "");
  return clean ? `${SAAD_APP_ORIGIN}/${clean}` : `${SAAD_APP_ORIGIN}/`;
}
