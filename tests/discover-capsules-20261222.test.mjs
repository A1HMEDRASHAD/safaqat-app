import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

/* Ahmed 2026-12-22: Discover capsules — one row, later corrected to
   stay fixed in place (no sticky; only the top banner moves)
   (الكل، كتب، بودكاست، كتب صوتية، then categories), quick filters in a
   bottom sheet behind a small filter button, no duplicated الكل rows.
   Filtering logic itself unchanged. */
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const discovery = read("www/js/discovery-engine.js");
const css = read("www/css/saad-redesign.css");

test("one capsules row in Ahmed's order, categories in the same row", () => {
  const order = ['label: "الكل"', 'label: "كتب"', 'label: "بودكاست"', 'label: "كتب صوتية"'];
  const idx = order.map((s) => discovery.indexOf(s));
  assert.ok(idx.every((i) => i > -1));
  assert.deepEqual([...idx].sort((a, b) => a - b), idx);
  assert.match(discovery, /discover-chips-row/);
  assert.match(discovery, /categories\.map\(\(c\) => `[\s\S]*?data-cat=/);
  assert.doesNotMatch(discovery, /label: "كل المحتوى"|<span>كل الكتب<\/span>/);
  assert.equal((discovery.match(/aria-label="نوع المحتوى/g) || []).length, 1);
});

test("quick filters live in a bottom sheet, logic preserved", () => {
  assert.match(discovery, /id="btn-discover-filters"/);
  assert.match(discovery, /ctx\.openSheet\(\{\s*title: "تصفية"/);
  assert.match(discovery, /data-sheet-qfilter/);
  for (const id of ["free", "available", "top_rated", "short", "medium", "long", "reading", "unread"]) {
    assert.ok(discovery.includes(`id: "${id}"`), id);
  }
  assert.match(discovery, /discoverState\.quickFilter = btn\.getAttribute\("data-sheet-qfilter"\)/);
});

test("capsules row stays fixed in place, never sticky (Ahmed correction)", () => {
  assert.match(css, /\.discover-chips-bar\{position:static;/);
  assert.doesNotMatch(css, /\.discover-chips-bar\{position:sticky/);
  assert.doesNotMatch(css, /body\.header-hidden \.discover-chips-bar/);
});

test("الكل resets type and category; category from podcast goes to books", () => {
  assert.match(discovery, /if \(discoverState\.contentType === "all"\) discoverState\.category = "all"/);
  assert.match(discovery, /if \(discoverState\.contentType === "podcast"\) discoverState\.contentType = "ebook"/);
});
