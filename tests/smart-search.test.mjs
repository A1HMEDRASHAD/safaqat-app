import { buildSmartSuggestions } from "../www/js/search-engine.js";
import assert from "node:assert/strict";
const items = [
  { title: "معركة الظلام", tags: ["استخبارات", "اليمن"], suggestions: ["معركة الظلام", "راوي الشمال", "الروايات"], popularity: 50 },
  { title: "تشيكارا", tags: ["خيال"], suggestions: ["تشيكارا", "راوي الشمال"], popularity: 90 },
  { title: "أثر", tags: ["رعب"], suggestions: ["أثر", "أحمد رشاد أحمد"], popularity: 10 },
];
// حرف واحد: لا اقتراحات
assert.deepEqual(buildSmartSuggestions(items, "ظ"), []);
// حرفان: إكمال من داخل العنوان + هاشتاق
const s1 = buildSmartSuggestions(items, "ظلا");
assert.ok(s1.some((s) => s.text.includes("الظلام")), JSON.stringify(s1));
const s2 = buildSmartSuggestions(items, "استخ");
assert.ok(s2.some((s) => s.kind === "tag" && s.text === "استخبارات"), JSON.stringify(s2));
// مؤلف
const s3 = buildSmartSuggestions(items, "راوي");
assert.ok(s3.some((s) => s.text === "راوي الشمال"), JSON.stringify(s3));
// همزات/تاء مربوطة
const s4 = buildSmartSuggestions(items, "معركه");
assert.ok(s4.some((s) => s.text === "معركة الظلام"), JSON.stringify(s4));
// لا تكرار ولا النص نفسه
const s5 = buildSmartSuggestions(items, "راوي الشمال");
assert.ok(!s5.some((s) => s.text === "راوي الشمال"));
console.log("smart-search suggestions OK", s1, s2);
