import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_HALF_LIFE_DAYS,
  recencyDecay,
  buildTasteProfile,
  rankBooksWithDiversity,
  rankQuotesWithDiversity,
  rankPodcastShows,
  loadPrefsState,
  resetForActiveProfile,
  setEnabledForActiveProfile,
  PreferencesEngine
} from "../www/js/modules/preferences-engine.js";
import { FEATURE_FLAGS } from "../www/js/core/feature-flags.js";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 21);

function makeMemoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k)
  };
}

const sampleBooks = [
  { id: "h1", title: "History of Cairo", authorName: "Author H", category: "تاريخ", tags: ["مصر"], ratingAvg: 4.5, readsCount: 200, favoritesCount: 40, createdMs: NOW - 10 * DAY },
  { id: "h2", title: "Old Kingdoms", authorName: "Author H", category: "تاريخ", tags: ["تراث"], ratingAvg: 4.4, readsCount: 150, favoritesCount: 30, createdMs: NOW - 20 * DAY },
  { id: "h3", title: "Desert Routes", authorName: "Author H2", category: "تاريخ", tags: ["سفر"], ratingAvg: 4.2, readsCount: 120, favoritesCount: 20, createdMs: NOW - 40 * DAY },
  { id: "h4", title: "Mediterranean Ports", authorName: "Author H3", category: "تاريخ", tags: ["تاريخ"], ratingAvg: 4.1, readsCount: 100, favoritesCount: 18, createdMs: NOW - 50 * DAY },
  { id: "h5", title: "Chronicles Five", authorName: "Author H", category: "تاريخ", tags: ["مصر"], ratingAvg: 4.0, readsCount: 90, favoritesCount: 15, createdMs: NOW - 60 * DAY },
  { id: "s1", title: "Stars and Time", authorName: "Author S", category: "علوم", tags: ["فلك"], ratingAvg: 4.9, readsCount: 800, favoritesCount: 220, createdMs: NOW - 5 * DAY },
  { id: "p1", title: "Quiet Poems", authorName: "Author P", category: "أدب", tags: ["شعر"], ratingAvg: 4.7, readsCount: 500, favoritesCount: 120, createdMs: NOW - 12 * DAY },
  { id: "t1", title: "Product Craft", authorName: "Author T", category: "تقنية", tags: ["تصميم"], ratingAvg: 4.6, readsCount: 320, favoritesCount: 70, createdMs: NOW - 15 * DAY }
];

test("feature flag, trilingual prefs named keys, zero Arabic leaks, and zero network calls", () => {
  assert.equal(FEATURE_FLAGS.FEATURE_OPTIONAL_PREFS, true);
  const src = fs.readFileSync(path.join(ROOT, "www/js/modules/preferences-engine.js"), "utf8");
  assert.doesNotMatch(src, /\bfetch\s*\(|XMLHttpRequest|sendBeacon/, "preferences engine must stay 100% on-device");

  const ar = JSON.parse(fs.readFileSync(path.join(ROOT, "www/locales/ar.json"), "utf8"));
  const en = JSON.parse(fs.readFileSync(path.join(ROOT, "www/locales/en.json"), "utf8"));
  const tr = JSON.parse(fs.readFileSync(path.join(ROOT, "www/locales/tr.json"), "utf8"));
  const prefKeys = Object.keys(ar.named).filter((k) => k.startsWith("prefs."));
  assert.ok(prefKeys.length >= 18);
  assert.ok(ar.named["prefs.because_read"].includes("لأنك قرأت"));
  assert.ok(ar.named["prefs.because_listened"].includes("لأنك استمعت"));
  for (const k of prefKeys) {
    assert.ok(String(en.named[k] || "").trim().length > 0, `en missing ${k}`);
    assert.ok(String(tr.named[k] || "").trim().length > 0, `tr missing ${k}`);
    assert.doesNotMatch(en.named[k], /[\u0600-\u06FF]/, `en leak in ${k}`);
    assert.doesNotMatch(tr.named[k], /[\u0600-\u06FF]/, `tr leak in ${k}`);
  }
});

test("recency decay fades old signals without erasing them", () => {
  assert.equal(recencyDecay(NOW, NOW), 1);
  const half = recencyDecay(NOW - DEFAULT_HALF_LIFE_DAYS * DAY, NOW);
  assert.ok(Math.abs(half - 0.5) < 0.001, `expected ~0.5, got ${half}`);
  assert.equal(recencyDecay(NOW - 365 * DAY, NOW), 0.15);
  assert.equal(recencyDecay(0, NOW), 0.55);
});

test("taste ranking boosts reading/listening signals, explains reasons, and prevents filter bubbles", () => {
  const taste = buildTasteProfile({
    books: sampleBooks,
    favorites: ["h1"],
    readingProgress: {
      h1: { percent: 100, finished: true, updatedAtMs: NOW - 2 * DAY },
      h2: { percent: 45, updatedAtMs: NOW - 3 * DAY }
    },
    podcastProgress: {
      ep1: { podcastTitle: "تصميم وتقنية", episodeTitle: "Product Craft", category: "تقنية", currentTime: 600, completed: true, updatedAtMs: NOW - DAY }
    },
    nowMs: NOW,
    userEnabled: true,
    isKids: false,
    flagEnabled: true
  });

  assert.equal(taste.active, true);
  assert.equal(taste.hasSignals, true);

  const ranked = rankBooksWithDiversity(sampleBooks, taste, {
    readingProgress: { h1: { percent: 100, finished: true } },
    nowMs: NOW,
    limit: 6,
    exploreEvery: 5
  });
  assert.equal(ranked.length, 6);

  // Finished book h1 penalized; unfinished matching history book rises near top with read reason
  const topIds = ranked.map((x) => x.book.id);
  assert.notEqual(topIds[0], "h1", "finished book should not sit at #1");
  const readExplained = ranked.find((x) => x.reason?.type === "read");
  assert.ok(readExplained, "expected explainable 'read' reason");
  const listenExplained = ranked.find((x) => x.reason?.type === "listened");
  assert.ok(listenExplained, "expected explainable 'listened' reason from podcast history");

  // Diversity + exploration: top 5 must not be all 'تاريخ' and slot #5 (index 4) explores
  const top5Cats = new Set(ranked.slice(0, 5).map((x) => x.book.category));
  assert.ok(top5Cats.size >= 3, `expected >=3 distinct categories in top 5, got ${[...top5Cats].join(",")}`);
  assert.ok(ranked.some((x) => x.reason?.type === "explore"), "expected at least one exploration pick");

  // Podcast suggestions show cross-domain 'read' and 'listened' reasons
  const shows = [
    { id: "sh1", title: "History Tales", genre: "تاريخ", author: "H Pod", popularity: 50 },
    { id: "sh2", title: "Product Weekly", genre: "تقنية", author: "T Pod", popularity: 40 },
    { id: "sh3", title: "Gardening Now", genre: "زراعة", author: "G Pod", popularity: 100 }
  ];
  const rankedShows = rankPodcastShows(shows, taste, { limit: 3, exploreEvery: 3 });
  assert.ok(rankedShows.some((x) => x.reason.type === "listened"));
  assert.ok(rankedShows.some((x) => x.reason.type === "read"));
});

test("personalization OFF and kids mode strictly disable profiling and labels", () => {
  const offTaste = buildTasteProfile({
    books: sampleBooks,
    favorites: ["h1"],
    readingProgress: { h2: { percent: 80, updatedAtMs: NOW - DAY } },
    nowMs: NOW,
    userEnabled: false,
    isKids: false,
    flagEnabled: true
  });
  assert.equal(offTaste.active, false);
  assert.equal(offTaste.hasSignals, false);
  const offBooks = rankBooksWithDiversity(sampleBooks, offTaste, { nowMs: NOW, limit: 5 });
  assert.equal(offBooks[0].book.id, "s1", "neutral order ranks highest-quality/popular book first");
  assert.ok(offBooks.every((x) => x.reason.type === "popular" && x.reason.label === ""));

  const kidsTaste = buildTasteProfile({
    books: sampleBooks,
    favorites: ["h1"],
    readingProgress: { h2: { percent: 80, updatedAtMs: NOW - DAY } },
    nowMs: NOW,
    userEnabled: true,
    isKids: true,
    flagEnabled: true
  });
  assert.equal(kidsTaste.active, false);
  assert.equal(kidsTaste.isKids, true);

  // Quotes in kids mode filter to kids category only without taste boosting
  const quotes = [
    { id: "q1", text: "Adult history", author: "Author H", category: "تاريخ", tags: [] },
    { id: "q2", text: "Kids adventure", author: "K", category: "أطفال", tags: ["kids"] }
  ];
  const kidsQuotes = rankQuotesWithDiversity(quotes, kidsTaste, { lang: "ar" });
  assert.deepEqual(kidsQuotes.map((q) => q.id), ["q2"]);
});

test("quote ranking avoids consecutive same author/category when active", () => {
  const taste = buildTasteProfile({
    books: sampleBooks,
    favorites: ["h1"],
    nowMs: NOW,
    userEnabled: true,
    isKids: false,
    flagEnabled: true
  });
  const quotes = [
    { id: "q1", text: "A", author: "Author H", category: "تاريخ", tags: [] },
    { id: "q2", text: "B", author: "Author H", category: "تاريخ", tags: [] },
    { id: "q3", text: "C", author: "Author S", category: "علوم", tags: [] }
  ];
  const ordered = rankQuotesWithDiversity(quotes, taste, { lang: "ar" });
  assert.equal(ordered[0].id, "q1");
  assert.equal(ordered[1].id, "q3", "diversity should separate two consecutive quotes from same author/category");
});

test("reset clears taste baseline without deleting user favorites or reading progress", () => {
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = makeMemoryStorage();
  try {
    const store = {
      activeProfileId: "p_test",
      books: sampleBooks,
      favorites: ["h1"],
      readLater: [],
      followedAuthors: [],
      authors: [],
      readingProgress: {
        h2: { percent: 60, updatedAtMs: NOW - 5 * DAY }
      },
      podcastProgress: {},
      podcastSubscriptions: [],
      recentSearches: []
    };
    PreferencesEngine.init(store, () => false);
    assert.equal(PreferencesEngine.isEnabledForActiveProfile(), true);
    assert.equal(PreferencesEngine.getActiveTasteProfile().hasSignals, true);

    // Reset taste signals
    resetForActiveProfile();
    // User's saved favorites & progress MUST remain untouched
    assert.deepEqual(store.favorites, ["h1"]);
    assert.equal(store.readingProgress.h2.percent, 60);
    // Yet active taste profile is now clean (pre-reset signals excluded)
    assert.equal(PreferencesEngine.getActiveTasteProfile().hasSignals, false);

    // Post-reset new reading signal immediately works again
    store.readingProgress.p1 = { percent: 35, updatedAtMs: Date.now() + 1000 };
    const afterNew = PreferencesEngine.getActiveTasteProfile();
    assert.equal(afterNew.hasSignals, true);
    assert.equal(afterNew.readAnchor?.book?.id, "p1");

    // Toggle off & back on persists per profile
    setEnabledForActiveProfile(false);
    assert.equal(loadPrefsState("p_test").enabled, false);
    assert.equal(PreferencesEngine.isEnabledForActiveProfile(), false);
    setEnabledForActiveProfile(true);
    assert.equal(PreferencesEngine.isEnabledForActiveProfile(), true);
  } finally {
    globalThis.localStorage = prevStorage;
  }
});
