import assert from "node:assert";
import fs from "node:fs";

const brainSrc = fs.readFileSync(new URL("../www/js/assistant-profile-brain.js", import.meta.url), "utf8");
const store = new Map();
globalThis.window = globalThis;
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
};
let current = {
  profileId: "p_zaha", profileName: "زهى", isKids: false, profileCount: 3,
  profileNames: ["أحمد", "زهى", "أنور"], favoriteIds: ["b1"], favoritesCount: 1,
  readingCount: 2, recentSearches: ["رواية غموض"], stats: { readingMinutes: 40, streakDays: 3 },
};
window.SaadAssistantContext = () => current;
eval(brainSrc);
const brain = window.SaadProfileBrain;

assert.match(brain.greeting("rawi"), /زهى/);
assert.match(brain.greeting("rawi"), /3 ملفات/);
assert.match(brain.explain("من أنا؟"), /زهى/);
assert.match(brain.explain("كم ملف عندي؟"), /أنور/);
assert.match(brain.explain("اشرح لي حد الأجهزة"), /حد الأجهزة/);
assert.match(brain.explain("هل بياناتي آمنة؟"), /آمنة/);
assert.match(brain.contextForAi(), /زهى/);
assert.doesNotMatch(brain.contextForAi(), /@/);

brain.saveMemory([{ role: "user", text: "أحب الغموض" }]);
assert.equal(brain.loadMemory()[0].text, "أحب الغموض");
current = { ...current, profileId: "p_anwar", profileName: "أنور" };
assert.equal(brain.loadMemory().length, 0, "ذاكرة كل ملف مستقلة");
assert.match(brain.greeting("mai"), /أنور/);

const byId = { b1: { id: "b1", category: "الروايات", authorName: "كاتب" } };
current = { ...current, profileId: "p_zaha", profileName: "زهى" };
assert.ok(brain.tasteScore({ category: "الروايات", authorName: "كاتب", title: "غموض" }, byId) > 10);

// التطبيق قراءة فقط: لا شراء ورقي ولا سلة في كود التطبيق
for (const f of ["assistant.js", "discovery-engine.js", "deeplink-views.js", "app.js"]) {
  const src = fs.readFileSync(new URL("../www/js/" + f, import.meta.url), "utf8");
  assert.doesNotMatch(src, /شراء نسخة ورقية|إضافة للسلة|أضف للسلة|اطلب الباكج/, f);
}
console.log("assistant-profile-brain tests ok");
