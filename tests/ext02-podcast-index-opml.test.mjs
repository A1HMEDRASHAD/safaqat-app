import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
import { parseOpmlXml, generateOpmlXml, isSafeFeedUrl } from "../www/js/modules/opml-manager.js";
import { normalizeGlobalShow, normalizeGlobalEpisode } from "../www/js/modules/global-podcasts.js";
import { isSafePublicHttps, isAudioPodcastFeed } from "../deploy-ready/safaqat-bridge-ext-02/podcast-index.mjs";
test("opml nested dedupe unsafe round-trip", () => {
  const p = parseOpmlXml(`<opml version="2.0"><body><outline text="F"><outline text="أ &amp; ب" xmlUrl="https://f.example.com/a.xml"/></outline><outline text="d" xmlUrl="https://f.example.com/a.xml/"/><outline text="x" xmlUrl="javascript:alert(1)"/></body></opml>`);
  assert.equal(p.subscriptions.length, 1); assert.equal(p.subscriptions[0].folderCategory, "F");
  assert.equal(parseOpmlXml(generateOpmlXml(p.subscriptions)).subscriptions.length, 1);
  assert.equal(isSafeFeedUrl("https://127.0.0.1/f"), false);
});
test("global items origin external, ssrf/audio filters", () => {
  assert.equal(normalizeGlobalShow({ feedId: 9, title: "t", feedUrl: "https://f/x" }).origin, "external");
  assert.equal(normalizeGlobalEpisode({ id: "e", audioUrl: "https://f/a.mp3" }).origin, "external");
  assert.equal(isSafePublicHttps("https://192.168.0.1/x"), false);
  assert.equal(isAudioPodcastFeed("<item><title>news</title></item>"), false);
});
test("no podcast index keys in app, flag on", () => {
  const engine = fs.readFileSync(new URL("../www/js/podcast-engine.js", import.meta.url), "utf8");
  assert.doesNotMatch(engine, /PODCAST_INDEX_API_(KEY|SECRET)/);
  const flags = fs.readFileSync(new URL("../www/js/core/feature-flags.js", import.meta.url), "utf8");
  assert.match(flags, /FEATURE_PODCAST_INDEX_OPML: true/);
});
