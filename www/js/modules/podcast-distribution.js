/* Ext-01: distribution links for a show. External shows keep their real feedUrl;
   SAAD-owned shows (future) use bridge RSS. Spotify/Apple shown only if present. */
export function showRssUrl(show={}){
  if(show.ownedBySaad&&show.slug)return `https://api.safaqatkitabiya.com/rss/podcast/${encodeURIComponent(show.slug)}.xml`;
  return /^https?:\/\//.test(show.feedUrl||"")?show.feedUrl:"";
}
export function distributionLinks(show={}){
  const out=[];const rss=showRssUrl(show);
  if(rss)out.push({id:"rss",label:"نسخ رابط RSS للبودكاست",url:rss,copy:true});
  if(/^https:\/\//.test(show.spotifyUrl||""))out.push({id:"spotify",label:"Spotify",url:show.spotifyUrl});
  if(/^https:\/\//.test(show.applePodcastsUrl||""))out.push({id:"apple",label:"Apple Podcasts",url:show.applePodcastsUrl});
  return out;
}
export async function copyRssLink(show,clipboard){
  const url=showRssUrl(show);if(!url)return false;
  const c=clipboard||globalThis.navigator?.clipboard;
  if(c?.writeText){await c.writeText(url);return true}
  return false;
}
