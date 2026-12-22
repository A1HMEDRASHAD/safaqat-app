/* Deploy-ready for safaqat-bridge (separate repo, live): SAAD-owned podcast RSS 2.0.
   Wire: GET /rss/podcast.xml and /rss/podcast/:slug.xml -> podcastRssResponse(shows,slug,env)
   env.PODCAST_OWNER_EMAIL required for Apple/Spotify verification. Public fields only. */
export const escapeXml=s=>String(s??"").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&apos;");
export const rfc2822=d=>new Date(d).toUTCString().replace("GMT","+0000");
const dur=s=>{s=Math.max(0,Math.round(+s||0));const h=String(Math.floor(s/3600)).padStart(2,"0"),m=String(Math.floor(s%3600/60)).padStart(2,"0"),x=String(s%60).padStart(2,"0");return `${h}:${m}:${x}`};
export function buildPodcastRss(show,env={}){
  const slug=show.slug||show.id, self=`https://api.safaqatkitabiya.com/rss/podcast/${slug}.xml`;
  const items=(show.episodes||[]).filter(e=>/^https:\/\//.test(e.audioUrl||"")&&+e.audioSizeBytes>0).map(e=>{
    const link=`https://app.safaqatkitabiya.com/episode/${encodeURIComponent(e.id)}?podcast=${encodeURIComponent(show.id)}`;
    const desc=`${e.description||""}\n\nاستمع في SAAD: ${link}`;
    return `<item><title>${escapeXml(e.title)}</title><guid isPermaLink="false">saad-ep-${escapeXml(e.id)}</guid><pubDate>${rfc2822(e.publishedAt)}</pubDate><link>${link}</link><description>${escapeXml(desc)}</description><content:encoded><![CDATA[${desc.replace(/]]>/g,"] ]>")}]]></content:encoded><enclosure url="${escapeXml(e.audioUrl)}" length="${Math.round(e.audioSizeBytes)}" type="${escapeXml(e.audioMimeType||"audio/mpeg")}"/><itunes:duration>${dur(e.durationSec)}</itunes:duration><itunes:explicit>${e.explicit?"true":"false"}</itunes:explicit><itunes:episodeType>full</itunes:episodeType>${e.coverUrl?`<itunes:image href="${escapeXml(e.coverUrl)}"/>`:""}</item>`;
  }).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel><title>${escapeXml(show.title)}</title><link>https://app.safaqatkitabiya.com/podcast/${encodeURIComponent(show.id)}</link><language>${escapeXml(show.language||"ar")}</language><description>${escapeXml(show.description||show.title)}</description><lastBuildDate>${rfc2822(show.updatedAt||Date.now())}</lastBuildDate><atom:link href="${self}" rel="self" type="application/rss+xml"/><itunes:author>${escapeXml(show.author||"SAAD")}</itunes:author><itunes:summary>${escapeXml(show.description||show.title)}</itunes:summary><itunes:type>episodic</itunes:type><itunes:explicit>false</itunes:explicit><itunes:owner><itunes:name>${escapeXml(show.author||"SAAD")}</itunes:name><itunes:email>${escapeXml(env.PODCAST_OWNER_EMAIL||"info@safaqatkitabiya.com")}</itunes:email></itunes:owner>${show.coverUrl?`<itunes:image href="${escapeXml(show.coverUrl)}"/>`:""}<itunes:category text="Arts"><itunes:category text="Books"/></itunes:category><podcast:locked>no</podcast:locked><podcast:guid>saad-show-${escapeXml(show.id)}</podcast:guid>\n${items}\n</channel></rss>`;
}
export function podcastRssResponse(show,env={}){
  if(!show)return new Response("not found",{status:404});
  return new Response(buildPodcastRss(show,env),{headers:{"Content-Type":"application/rss+xml; charset=utf-8","Cache-Control":"public, max-age=300, stale-while-revalidate=900"}});
}
