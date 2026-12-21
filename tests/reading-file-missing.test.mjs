import { readFileSync } from "node:fs";
import assert from "node:assert";

const core = readFileSync(new URL("../www/js/core-sync.js", import.meta.url), "utf8");
const discovery = readFileSync(new URL("../www/js/discovery-engine.js", import.meta.url), "utf8");
const app = readFileSync(new URL("../www/js/app.js", import.meta.url), "utf8");

// إلكتروني/مزدوج بلا ملف: مرئي للبيانات والمناقشة، لا قراءة ولا استحقاق
assert.match(core, /isReadingFileMissing\(book\) \{\s*return Boolean\(book\) && !isPaperOnlyBook\(book\) && book\.hasEbook !== true;/);
assert.match(core, /غير متاح للقراءة حالياً — متاح للاستعراض والمناقشة/);
assert.match(core, /canReadBookFull\(book\) \{\s*if \(!book \|\| isPaperOnlyBook\(book\) \|\| isReadingFileMissing\(book\)\) return false;/);
assert.match(core, /currentEntitlementBasis\(book\) \{\s*if \(!book \|\| isPaperOnlyBook\(book\) \|\| isReadingFileMissing\(book\)\) return null;/);
// الورقي فقط يبقى خارج التطبيق، والمفقود ملفه لا يُحذف من المرئي
assert.match(core, /getVisibleBooks\(\)[\s\S]*?if \(isPaperOnlyBook\(b\)\) return false;/);
assert.doesNotMatch(core, /getVisibleBooks\(\)[\s\S]{0,300}isReadingFileMissing\(b\)\) return false;/);

// لا زر قراءة/معاينة/تنزيل ولا إجراء قراءة في الشريط عند غياب الملف
assert.match(discovery, /paperOnly \|\| readingFileMissing\s*\? `<div class="stat-pill neutral reading-missing-pill" role="status"/);
assert.match(discovery, /\.\.\.\(paperOnly \|\| readingFileMissing \? \[\] : \[\{/);
assert.match(discovery, /\$\{paperOnly \|\| readingFileMissing \? "" : `[\s\S]*?btn-detail-offline/);
assert.match(app, /isReadingFileMissing\(opts\.book\)[\s\S]*?READING_FILE_MISSING_LABEL/);

console.log("reading-file-missing: ok");
