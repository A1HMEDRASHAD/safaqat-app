import test from "node:test";import assert from "node:assert";
import {buildPodcastRss,escapeXml} from "../deploy-ready/safaqat-bridge-ext-01/podcast-rss.mjs";
import {showRssUrl,distributionLinks} from "../www/js/modules/podcast-distribution.js";
test("rss valid essentials, no protected leak",()=>{const x=buildPodcastRss({id:"s",slug:"s",title:"أ & ب",episodes:[{id:"e",title:"ح",audioUrl:"https://x/a.mp3",audioSizeBytes:10,publishedAt:0}]});
 assert.match(x,/saad-ep-e/);assert.doesNotMatch(x,/r2Key|safaqat_cloud/);assert.equal(escapeXml("<&>"),"&lt;&amp;&gt;")});
test("distribution real feed, hidden empty spotify",()=>{assert.equal(showRssUrl({feedUrl:"https://f/x.xml"}),"https://f/x.xml");
 assert.equal(distributionLinks({feedUrl:"https://f/x.xml"}).length,1)});
