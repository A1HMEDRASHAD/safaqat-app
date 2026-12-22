import {buildPodcastRss} from "../deploy-ready/safaqat-bridge-ext-01/podcast-rss.mjs";
const xml=buildPodcastRss({id:"s1",slug:"s1",title:'كتب & "أدب"',author:"SAAD",description:"وصف <تجريبي>",coverUrl:"https://x.test/c.jpg",updatedAt:"2026-12-22T04:00:00Z",episodes:[{id:"e1",title:"حلقة & أولى",description:"نص",audioUrl:"https://x.test/a.mp3",audioSizeBytes:12345,durationSec:3661,publishedAt:"2026-12-22T04:00:00Z"}]},{PODCAST_OWNER_EMAIL:"info@safaqatkitabiya.com"});
const need=["<rss version=\"2.0\"","itunes:owner","podcast:guid","saad-ep-e1","enclosure","length=\"12345\"","Tue, 22 Dec 2026 04:00:00 +0000","app.safaqatkitabiya.com/episode/e1","&amp;"];
const bad=need.filter(n=>!xml.includes(n));
if(bad.length||/r2Key|filePath|safaqat_cloud/.test(xml)){console.error("RSS FAIL",bad);process.exit(1)}
console.log("RSS OK",xml.length);
