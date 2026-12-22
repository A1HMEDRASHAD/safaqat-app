#!/usr/bin/env node
/* Ext-02 verify: OPML parse/generate round-trip, dedupe, unsafe rejection,
   SSRF + audio-only filters from the bridge module. Exit 1 on any failure. */
import { parseOpmlXml, generateOpmlXml, planOpmlImport } from "../www/js/modules/opml-manager.js";
import { isSafePublicHttps, isAudioPodcastFeed } from "../deploy-ready/safaqat-bridge-ext-02/podcast-index.mjs";
let fail = 0;
const ok = (cond, msg) => { if (!cond) { fail++; console.error("FAIL:", msg); } };
const sample = `<?xml version="1.0"?><opml version="2.0"><head><title>x</title></head><body>
<outline text="تاريخ"><outline text="بودكاست &amp; قصص" title="بودكاست &amp; قصص" xmlUrl="https://feeds.example.com/a.xml" htmlUrl="https://example.com"/></outline>
<outline text="dup" xmlurl="https://feeds.example.com/a.xml/"/>
<outline text="evil" xmlUrl="javascript:alert(1)"/>
<outline text="local" xmlUrl="http://127.0.0.1/feed"/>
<outline text="priv" xmlUrl="https://192.168.1.5/feed"/>
<outline text="second" xmlUrl="https://feeds.example.org/b.xml"/>
</body></opml>`;
const parsed = parseOpmlXml(sample);
ok(parsed.ok && parsed.subscriptions.length === 2, `expected 2 subs got ${parsed.subscriptions.length}`);
ok(parsed.subscriptions[0].title.includes("&"), "arabic/& title decoded");
ok(parsed.subscriptions[0].folderCategory === "تاريخ", "nested folder kept");
ok(parsed.rejected >= 3, "unsafe/dup rejected");
const plan = planOpmlImport(parsed, [{ feedUrl: "https://feeds.example.com/a.xml" }]);
ok(plan.fresh.length === 1 && plan.already.length === 1, "import plan dedupe vs existing");
const out = generateOpmlXml(parsed.subscriptions);
const round = parseOpmlXml(out);
ok(round.subscriptions.length === 2 && round.subscriptions[0].feedUrl === parsed.subscriptions[0].feedUrl, "round-trip");
ok(/<dateCreated>/.test(out) && /SAAD Podcast Subscriptions/.test(out), "opml head");
ok(!isSafePublicHttps("https://10.0.0.1/x") && !isSafePublicHttps("http://example.com/x")
  && !isSafePublicHttps("https://localhost/x") && isSafePublicHttps("https://feeds.example.com/x"), "SSRF filter");
ok(isAudioPodcastFeed('<enclosure url="https://x/a.mp3" type="audio/mpeg"/>'), "audio feed accepted");
ok(!isAudioPodcastFeed("<rss><channel><item><title>news</title></item></channel></rss>"), "news feed rejected");
ok(!parseOpmlXml("<html>no</html>").ok, "non-opml rejected");
console.log(fail ? `verify-opml-podcast: ${fail} failures` : "verify-opml-podcast: OK");
process.exit(fail ? 1 : 0);
