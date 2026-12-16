import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  generateDeviceKey,
  isUsableDeviceKey,
  encryptBlobForVault,
  decryptBlobFromVault
} from "../www/js/vault-crypto.js";
import {
  normalizeSearchText,
  rankSearchItems,
  addRecentSearch,
  normalizeRecentSearches
} from "../www/js/search-engine.js";
import {
  mergeProgressMap,
  shouldApplyRemoteField,
  computeOfflineVerifyByMs,
  decideOfflineAccess
} from "../www/js/sync-merge.js";
import { DeepLinksBridge } from "../www/js/native-bridge.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("AES-GCM: مفتاح غير قابل للتصدير، دورة تشفير/فك، وAAD يمنع النقل", async () => {
  const key = await generateDeviceKey();
  assert.equal(key.extractable, false);
  assert.equal(isUsableDeviceKey(key), true);
  await assert.rejects(() => crypto.subtle.exportKey("raw", key));

  const plain = new Blob(["نص الكتاب السري ".repeat(50)], { type: "application/pdf" });
  const cipher = await encryptBlobForVault(key, plain, "offline_cloud_books:main:book1");
  assert.equal(cipher.alg, "AES-GCM-256");
  assert.equal(cipher.iv.length, 12);
  assert.ok(cipher.data.size > plain.size); // + GCM tag
  const cipherText = Buffer.from(await cipher.data.arrayBuffer()).toString("utf8");
  assert.ok(!cipherText.includes("نص الكتاب السري"));

  const back = await decryptBlobFromVault(key, cipher, "offline_cloud_books:main:book1");
  assert.equal(back.type, "application/pdf");
  assert.equal(await back.text(), await plain.text());

  // نفس النص المشفر في سياق كتاب/ملف آخر لا يُفك
  await assert.rejects(
    () => decryptBlobFromVault(key, cipher, "offline_cloud_books:main:book2"),
    (err) => err.code === "vault_decrypt_failed"
  );
  // مفتاح آخر لا يفك
  const other = await generateDeviceKey();
  await assert.rejects(() => decryptBlobFromVault(other, cipher, "offline_cloud_books:main:book1"));
  // IV مختلف كل مرة
  const cipher2 = await encryptBlobForVault(key, plain, "offline_cloud_books:main:book1");
  assert.notDeepEqual(cipher.iv, cipher2.iv);
});

test("بحث: تطبيع عربي، رموز متعددة، تسامح إملائي، وترتيب العنوان أولاً", () => {
  assert.equal(normalizeSearchText("الإسلامُ والتَّاريخ"), "الاسلام والتاريخ");
  const items = [
    { title: "تاريخ اليمن الحديث", subtitle: "أحمد رشاد", keywords: "تعز", popularity: 100 },
    { title: "رواية البحر", subtitle: "كاتب آخر", keywords: "تاريخ اليمن", popularity: 99999 },
    { title: "مقدمة في الاقتصاد", subtitle: "باحث", keywords: "" }
  ];
  const byTitle = rankSearchItems(items, "تاريخ اليمن");
  assert.equal(byTitle[0].item.title, "تاريخ اليمن الحديث");
  assert.equal(byTitle.length, 2); // AND: الثالث لا يطابق
  const fuzzy = rankSearchItems(items, "التاريح"); // خطأ حرف واحد في رمز طويل
  assert.ok(fuzzy.some((r) => r.item.title.includes("تاريخ")));
  assert.equal(rankSearchItems(items, "ززززز").length, 0);
});

test("بحث أخير: إزالة تكرار بالتطبيع وحد أقصى وترتيب الأحدث أولاً", () => {
  let list = [];
  list = addRecentSearch(list, "تاريخ اليمن", { nowMs: 1 });
  list = addRecentSearch(list, "روايات", { nowMs: 2 });
  list = addRecentSearch(list, "تاريخ اليمن", { nowMs: 3 });
  assert.deepEqual(list.map((x) => x.query), ["تاريخ اليمن", "روايات"]);
  assert.equal(addRecentSearch(list, "  ").length, 2);
  assert.deepEqual(
    normalizeRecentSearches([{ query: "أ" }, { query: "تاريخ" }, "تاريخ", { query: "بحر" }]).map((x) => x.query),
    ["تاريخ", "بحر"]
  );
});

test("دمج تقدم: الأحدث يفوز، الحذف البعيد ينتشر، الكتابة المعلقة تبقى", () => {
  const now = 100000;
  const local = {
    a: { bookId: "a", page: 10, updatedAtMs: now - 1000 },
    b: { bookId: "b", page: 5, updatedAtMs: now - 60000 },
    c: { bookId: "c", page: 7, updatedAtMs: now - 2000 }
  };
  const remote = {
    a: { bookId: "a", page: 3, updatedAtMs: now - 5000 }, // أقدم: المحلي يبقى
    c: { bookId: "c", page: 9, updatedAtMs: now - 1000 } // أحدث: البعيد يفوز
    // b غائب بعيداً وقديم محلياً => حذف من جهاز آخر
  };
  const { next, changed } = mergeProgressMap(local, remote, { nowMs: now });
  assert.equal(changed, true);
  assert.equal(next.a.page, 10);
  assert.equal(next.c.page, 9);
  assert.equal(next.b, undefined);

  const pending = mergeProgressMap(
    { x: { bookId: "x", page: 1, updatedAtMs: now - 1000 } },
    {},
    { nowMs: now }
  );
  assert.equal(pending.next.x.page, 1);
});

test("حقول ملف/إعدادات: صدى الكتابة الذاتية يُتجاهل والأحدث يُطبق", () => {
  assert.equal(shouldApplyRemoteField(5000, 5000), false);
  assert.equal(shouldApplyRemoteField(5000, 4000), false);
  assert.equal(shouldApplyRemoteField(5000, 6000), true);
  assert.equal(shouldApplyRemoteField(0, 0), true); // بيانات قديمة بلا طابع
  assert.equal(shouldApplyRemoteField(5000, 0), false);
});

test("استحقاق أوفلاين: موعد إعادة فحص مقطوع بانتهاء الاشتراك وقفل صارم", () => {
  const verifiedAt = 1_000_000;
  const exp = verifiedAt + 2 * 24 * 3600 * 1000;
  assert.equal(
    computeOfflineVerifyByMs({ basis: "subscription", verifiedAtMs: verifiedAt, subscriptionExpiresAtMs: exp }),
    exp
  );
  assert.ok(
    computeOfflineVerifyByMs({ basis: "freeOrAuthor", verifiedAtMs: verifiedAt }) >
      computeOfflineVerifyByMs({ basis: "subscription", verifiedAtMs: verifiedAt })
  );

  const record = { entitlement: { ownerUid: "u1", verifyByMs: 2000 } };
  assert.equal(decideOfflineAccess(record, { online: true, nowMs: 9999, currentUid: "u1" }).action, "reverify-online");
  assert.equal(decideOfflineAccess(record, { online: false, nowMs: 1999, currentUid: "u1" }).action, "allow-offline");
  assert.equal(decideOfflineAccess(record, { online: false, nowMs: 2000, currentUid: "u1" }).action, "locked-expired");
  assert.equal(decideOfflineAccess(record, { online: false, nowMs: 1000, currentUid: "u2" }).action, "locked-owner");
  assert.equal(decideOfflineAccess(record, { online: false, nowMs: 1000, currentUid: "" }).action, "locked-owner");
  assert.equal(decideOfflineAccess({}, { online: false, nowMs: 1000 }).action, "locked-unverified");
  assert.equal(decideOfflineAccess(null, { online: false }).action, "missing");
});

test("فحوص ثابتة: فرض FLAG_SECURE داخل القارئ ومنع نسخ الجسر وتشفير الحفظ", () => {
  const reader = read("www/js/reader-engine.js");
  assert.match(reader, /enforceScreenshotProtection\(\)/);
  assert.match(reader, /revalidateOfflineBookEntitlement\(session\.bookId\)/);
  assert.match(reader, /session\.protectedContent \? "" :/); // لا شريط تحديد للجسر
  assert.match(reader, /if \(!session\.protectedContent\) \{\s*\n\s*const textLayer/);

  const bridge = read("www/js/native-bridge.js");
  assert.match(bridge, /flag_secure_failed/);
  assert.match(bridge, /res\?\.secure === true/);

  const java = read("scripts/configure-android.mjs");
  assert.match(java, /FLAG_SECURE state mismatch/);
  assert.match(java, /ret\.put\("secure", secure\)/);

  const core = read("www/js/core-sync.js");
  assert.match(core, /onSnapshot\(doc\(db, "users", uid, "profiles", pid\)/);
  assert.match(core, /reading_progress/);
  assert.match(core, /recentSearches/);
  assert.match(core, /migrateVaultEncryption/);
  // لا مسار حفظ تنزيل بنص صريح: الحفظ يمر بالتشفير دائماً
  assert.match(core, /const cipher = await encryptForVault\(blob, vaultContext\.cloudBook/);
  assert.match(core, /const cipher = await encryptForVault\(blob, vaultContext\.episode/);
  assert.match(core, /const cipher = await encryptForVault\(blob, vaultContext\.chunk/);

  const podcast = read("www/js/podcast-engine.js");
  assert.match(podcast, /res\.status !== 206/);
  assert.match(podcast, /Chunk size mismatch/);
});

test("روابط عميقة: كتاب ومؤلف وباكج وباقة بكل الصيغ", () => {
  const f = DeepLinksBridge.parseAppUrlToRoute;
  assert.equal(f("saad://book/b1"), "book/b1");
  assert.equal(f("saad://author/a1"), "author/a1");
  assert.equal(f("saad://bundle/bundle-1"), "bundle/bundle-1");
  assert.equal(f("saad://bundle/b1,b2,b3"), "bundle/b1,b2,b3");
  assert.equal(f("saad://bundle/auto/b1.b2.b3"), "bundle/b1,b2,b3");
  assert.equal(f("saad://package/p1"), "package/p1");
  assert.equal(f("saad://subscriptions"), "subscriptions");
  assert.equal(f("https://safaqatkitabiya.com/?p=book&id=b1"), "book/b1");
  assert.equal(f("https://safaqatkitabiya.com/?p=author&id=a1"), "author/a1");
  assert.equal(f("https://safaqatkitabiya.com/?p=bundle&ids=b1,b2"), "bundle/b1,b2");
  assert.equal(f("https://safaqatkitabiya.com/?p=bundle&id=bundle-1"), "bundle/bundle-1");
  assert.equal(f("https://safaqatkitabiya.com/?p=subscriptions"), "subscriptions");
  assert.equal(f("https://api.safaqatkitabiya.com/book/b1"), "book/b1");
  assert.equal(f("https://api.safaqatkitabiya.com/author/a1"), "author/a1");
  assert.equal(f("https://api.safaqatkitabiya.com/bundle/auto/b1.b2.b3"), "bundle/b1,b2,b3");
  assert.equal(f("https://api.safaqatkitabiya.com/bundle/bundle-1"), "bundle/bundle-1");
  assert.equal(f("https://app.safaqatkitabiya.com/#bundle/b1,b2"), "bundle/b1,b2");
  assert.equal(f("https://evil.example.com/book/b1"), "");
});

test("روابط عميقة: الموجّه والعرضان موجودان في التطبيق", () => {
  const app = read("www/js/app.js");
  assert.match(app, /renderBundleView/);
  assert.match(app, /renderPackagesView/);
  const views = read("www/js/deeplink-views.js");
  assert.match(views, /collection\(db, "bundles"\)/);
  assert.match(views, /collection\(db, "packages"\)/);
  const manifest = read("scripts/configure-android.mjs");
  assert.match(manifest, /api\.safaqatkitabiya\.com/);
});
