import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read=(p)=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("finished reading: confirm, cloud stats, local+cloud, no delete",()=>{
 const core=read("www/js/core-sync.js"), disc=read("www/js/discovery-engine.js"), lib=read("www/js/library-engine.js"), set=read("www/js/modules/stats-engine.js");
 assert.ok(core.includes("export async function markBookFinished"));
 assert.ok(core.includes("finished: true")&&core.includes("percent: 100"));
 assert.ok(core.includes("Store.stats.booksCompleted = finishedBooksCount()"));
 assert.ok(core.includes('doc(db, "users", Store.user.uid, "reading_progress", profileScopedKey(id))'));
 assert.ok(!core.split("markBookFinished")[1].split("recordActivityMinutes")[0].includes('startsWith("local_")) return'));
 for(const src of [disc,lib]){
   assert.ok(src.includes("أتممت القراءة"));
   assert.ok(src.includes("هل أنت متأكد أنك أتممت قراءة هذا الكتاب"));
   assert.ok(src.includes("لن يُحذف الكتاب"));
   assert.ok(src.includes("markBookFinished"));
 }
 assert.ok(lib.includes("isLocal: true"));
 assert.ok(set.includes("كتب أتممت قراءتها"));
});
