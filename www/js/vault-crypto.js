/* ============================================================================
 * تشفير تنزيلات الخزنة (AES-256-GCM) بمفتاح جهاز غير قابل للتصدير
 * - المفتاح يُولَّد بـ extractable:false ويُحفظ كـ CryptoKey في IndexedDB؛
 *   لا يمكن تصدير مادته الخام عبر WebCrypto، وكل سجل له IV عشوائي مستقل.
 * - AAD يربط النص المشفر بسياقه (المخزن/الملف/المعرّف) فيمنع نقل سجل
 *   مشفر من كتاب/ملف شخصي إلى آخر وفكّه هناك.
 * - فشل التشفير = فشل مغلق: لا يُحفظ أي تنزيل بنص صريح احتياطياً.
 * ملاحظة حدود: هذا ليس Android Keystore عتادياً؛ من يملك أصل التطبيق
 * (XSS داخل الأصل أو جهاز مروّت) يستطيع استدعاء فك التشفير بالمفتاح
 * دون تصديره. الحماية هنا ضد قراءة ملفات/قاعدة الجهاز الخام مباشرة.
 * ========================================================================== */

export const VAULT_CRYPTO_ALG = "AES-GCM-256";
export const VAULT_KEY_ID = "saad_device_key_v1";

function subtle() {
  const c = globalThis.crypto;
  if (!c?.subtle || typeof c.getRandomValues !== "function") {
    const err = new Error("التشفير الآمن غير متاح على هذا الجهاز، لذلك لن يُحفظ التنزيل بنص صريح.");
    err.code = "vault_crypto_unavailable";
    throw err;
  }
  return c.subtle;
}

export async function generateDeviceKey() {
  return subtle().generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export function isUsableDeviceKey(key) {
  return Boolean(
    key &&
      key.type === "secret" &&
      key.extractable === false &&
      key.algorithm?.name === "AES-GCM" &&
      Array.isArray(key.usages) &&
      key.usages.includes("encrypt") &&
      key.usages.includes("decrypt")
  );
}

function aadBytes(context) {
  return new TextEncoder().encode(`saad-vault-v1::${String(context || "")}`);
}

export async function encryptBlobForVault(key, blob, context) {
  if (!isUsableDeviceKey(key)) {
    const err = new Error("مفتاح تشفير الجهاز غير صالح، لذلك لن يُحفظ التنزيل بنص صريح.");
    err.code = "vault_key_invalid";
    throw err;
  }
  if (!blob || typeof blob.arrayBuffer !== "function") {
    throw new Error("لا توجد بيانات لحفظها في الخزنة المشفرة.");
  }
  const plain = await blob.arrayBuffer();
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const cipherBuffer = await subtle().encrypt(
    { name: "AES-GCM", iv, additionalData: aadBytes(context), tagLength: 128 },
    key,
    plain
  );
  return {
    alg: VAULT_CRYPTO_ALG,
    keyId: VAULT_KEY_ID,
    iv: Array.from(iv),
    plainSizeBytes: plain.byteLength,
    plainType: String(blob.type || "application/octet-stream"),
    // Blob مشفر فقط؛ لا يحتوي أي بايت من النص الصريح.
    data: new Blob([cipherBuffer], { type: "application/octet-stream" })
  };
}

export async function decryptBlobFromVault(key, cipher, context) {
  if (!isUsableDeviceKey(key) || !cipher || cipher.alg !== VAULT_CRYPTO_ALG) {
    const err = new Error("بيانات الخزنة المشفرة غير صالحة.");
    err.code = "vault_cipher_invalid";
    throw err;
  }
  const iv = Uint8Array.from(Array.isArray(cipher.iv) ? cipher.iv : []);
  if (iv.byteLength !== 12 || !cipher.data || typeof cipher.data.arrayBuffer !== "function") {
    const err = new Error("بيانات الخزنة المشفرة ناقصة.");
    err.code = "vault_cipher_invalid";
    throw err;
  }
  let plainBuffer;
  try {
    plainBuffer = await subtle().decrypt(
      { name: "AES-GCM", iv, additionalData: aadBytes(context), tagLength: 128 },
      key,
      await cipher.data.arrayBuffer()
    );
  } catch (_) {
    const err = new Error("تعذر فك تشفير النسخة المحفوظة (قد يكون مفتاح الجهاز تغيّر).");
    err.code = "vault_decrypt_failed";
    throw err;
  }
  if (
    Number.isFinite(Number(cipher.plainSizeBytes)) &&
    Number(cipher.plainSizeBytes) !== plainBuffer.byteLength
  ) {
    const err = new Error("حجم النسخة المحفوظة لا يطابق سجلها المشفر.");
    err.code = "vault_cipher_invalid";
    throw err;
  }
  return new Blob([plainBuffer], { type: cipher.plainType || "application/octet-stream" });
}

export function hasVaultCipher(record) {
  return Boolean(record?.cipher?.alg === VAULT_CRYPTO_ALG && record.cipher.data);
}

export function hasPlaintextBlob(record) {
  return Boolean(record?.blob && typeof record.blob.arrayBuffer === "function");
}
