import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const pod = read("www/js/podcast-engine.js");
const disc = read("www/js/discovery-engine.js");
const lib = read("www/js/library-engine.js");

test("podcast capsules: one static row, tabs+categories, filter sheet", () => {
  assert.equal((pod.match(/discover-chips-bar/g) || []).length, 1);
  assert.match(pod, /id="btn-pod-filters"/);
  assert.match(pod, /data-sheet-dur/);
  assert.doesNotMatch(pod, /chip-compact \$\{podState\.activeCat/);
  assert.match(pod, /PODCAST_CATEGORIES\.map\(\(cat\) => `[\s\S]*?data-pod-cat/);
});

test("audiobook podcasts suggested a lot in discover + podcast tab", () => {
  for (const term of ["كتاب صوتي", "رواية صوتية", "كتب مسموعة", "audiobook"]) {
    assert.ok(pod.includes(term) && disc.includes(term), term);
  }
  assert.match(pod, /كتب صوتية بارزة/);
  assert.match(disc, /audioQueue/);
  assert.match(disc, /"pod", "audio", "mixed"/);
  assert.match(pod, /id: "audiobooks"/);
});

test("my space: listening history resumes, subs, cloud progress fallback", () => {
  assert.match(lib, /getRecentPodcastHistory\(\{ limitCount: 40, includeCompleted: true \}\)/);
  assert.match(lib, /data-pod-hist-resume/);
  assert.match(lib, /playEpisode\?\.\(ep, \{ ctx \}\)/);
  assert.match(lib, /اشتراكات البودكاست/);
  assert.match(lib, /!cb && prog\.title/);
});
