import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const read=(p)=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("stats card is an elegant widget: icons, real-data charts, light+dark identity",()=>{
 const s=read("www/js/modules/stats-engine.js"), set=read("www/js/settings-engine.js"), c=read("www/css/saad-redesign.css");
 for(const t of ["stats-widget","إحصائياتي","bar-chart-3","flame","book-open-check","book-open","podcast","stats-streak-dots","stats-bar"]) assert.ok(s.includes(t),t);
 // charts derive only from real numbers: streak dots capped at 7, time bars relative to the larger real total
 assert.ok(s.includes("Math.min(statStreak, 7)"));
 assert.ok(s.includes("statTimeMax = Math.max(statReading, statListening)"));
 assert.ok(s.includes("statReadingPct")&&s.includes("statListeningPct"));
 // Ahmed 2026-12-22: stats/flame/goals on their own page, never settings/account
 assert.ok(!set.includes("stats-widget"));
 for(const t of [".reading-streak-banner.stats-widget",".stats-widget-grid",".stats-tile-icon",".stats-dot.is-on","var(--card-solid)","var(--text-primary)","var(--bg-paper-warm)","prefers-reduced-motion"]) assert.ok(c.includes(t),t);
});
