import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { distributionLinks } from "../www/js/modules/podcast-distribution.js";

test("podcast share is the SAAD link, no RSS copy link offered", () => {
  const links = distributionLinks({
    feedUrl: "https://example.com/feed.xml",
    spotifyUrl: "https://open.spotify.com/show/x",
    applePodcastsUrl: "https://podcasts.apple.com/x",
  });
  assert.deepEqual(links.map((l) => l.id), ["spotify", "apple"]);
  assert.equal(distributionLinks({ feedUrl: "https://example.com/feed.xml" }).length, 0);

  const engine = readFileSync(new URL("../www/js/podcast-engine.js", import.meta.url), "utf8");
  assert.ok(!engine.includes("copyRssLink"), "no RSS copy handler");
  assert.ok(!engine.includes("نسخ رابط RSS"), "no RSS copy label");
  assert.ok(engine.includes("saadShareUrl(`podcast/${encodeURIComponent(show.id)}`)"), "show share = SAAD link");
  assert.ok(engine.includes("saadShareUrl(`episode/${encodeURIComponent(ep.id)}"), "episode share = SAAD link");
});
