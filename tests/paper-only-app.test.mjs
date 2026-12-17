import { readFileSync } from "node:fs";
import assert from "node:assert";

const core = readFileSync(new URL("../www/js/core-sync.js", import.meta.url), "utf8");
const assistant = readFileSync(new URL("../www/js/assistant.js", import.meta.url), "utf8");

// الورقي فقط لا يدخل بيانات التطبيق من أي مسار: تحميل، كاش، تحديث، أوفلاين، مرئي
assert.match(core, /getVisibleBooks\(\)[\s\S]*?if \(isPaperOnlyBook\(b\)\) return false;/);
assert.match(core, /parsed\.books\.filter\(\(b\) => !isPaperOnlyBook\(b\)\)/);
assert.match(core, /catalogBooks[\s\S]*?\.filter\(\(b\) => !isPaperOnlyBook\(b\)\)/);
// حل الحصة: لا قراءة مجموعة books/authors من Firestore عند التشغيل
assert.doesNotMatch(core, /getDocs\(collection\(db, "books"\)\)/);
assert.doesNotMatch(core, /getDocs\(collection\(db, "authors"\)\)/);
assert.match(core, /bridgeJson\("\/catalog\/books\.json"\)/);
assert.match(core, /if \(isPaperOnlyBook\(fresh\)\) \{[\s\S]*?return null;/);
assert.match(core, /freshBook && !isPaperOnlyBook\(freshBook\)/);

// مساعد التطبيق لا يرشّح الورقي؛ اللاندنغ (موقع) يبقى كما هو
assert.match(assistant, /MODE !== "app" \|\| \(b && \(b\.availability === "both" \|\| b\.availability === "ebook_only"\)\)/);

// تصنيف الأطفال يثبت من الفئة حتى لو غاب العلم، والفرع يقرأ من أي حقل
assert.match(core, /String\(d\.category \|\| ""\)\.trim\(\) === "أدب الأطفال"/);
assert.match(core, /branchName: String\(d\.branchName \|\| d\.branch \|\| ""\)/);

console.log("paper-only-app: ok");
