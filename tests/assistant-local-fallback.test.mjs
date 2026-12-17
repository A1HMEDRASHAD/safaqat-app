import assert from "node:assert";
import fs from "node:fs";
const src = fs.readFileSync(new URL("../www/js/assistant.js", import.meta.url), "utf8");
const brainSrc = fs.readFileSync(new URL("../www/js/assistant-profile-brain.js", import.meta.url), "utf8");
// بودكاست محدد قبل العام + خريطة مزاج + أطفال بالفئة + إيقاف/تسامح + شرح فوري + غياب نموذج + إكمال/قدرات
assert.match(src, /بودكاست محدد بالاسم قبل العام/);
assert.ok(src.indexOf("podHits") < src.indexOf('أنقلك إلى البودكاست مباشرة'), "المحدد قبل العام");
assert.match(src, /MOOD_MAP/); assert.match(src, /moodPicks/);
assert.match(src, /isKidsBook/); assert.match(src, /visibleCatalog/);
assert.match(src, /STOPWORDS/); assert.match(src, /editClose/);
assert.match(src, /markAiAbsent/); assert.match(src, /aiAbsentAt/);
assert.match(src, /قدراتك/); assert.match(src, /اكمل قراءتي/);
assert.match(brainSrc, /continueReading/);
assert.match(brainSrc, /اطفال/);
// سلوك فعلي لعقل الملف: إكمال قراءة + أطفال بالفئة
globalThis.window = globalThis;
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)) };
let current = { profileId:"p1", profileName:"زهى", isKids:true, profileCount:1, profileNames:["زهى"],
  favoriteIds:[], recentSearches:[], readingProgress:{ b2:{percent:40,updatedAt:9}, b1:{percent:90,updatedAt:1} } };
window.SaadAssistantContext = () => current;
eval(brainSrc);
const brain = window.SaadProfileBrain;
const cont = brain.continueReading([{id:"b1",title:"أ"},{id:"b2",title:"ب"}]);
assert.equal(cont.book.id, "b2"); assert.equal(cont.percent, 40);
assert.ok(brain.tasteScore({category:"أدب الأطفال",title:"حكاية"}, {}) > -100, "طفل بالفئة مقبول");
assert.ok(brain.tasteScore({category:"الروايات",title:"رواية"}, {}) <= -100, "غير طفل مرفوض");
console.log("assistant-local-fallback tests ok");
