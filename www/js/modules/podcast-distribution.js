/* Distribution links for a show: Spotify/Apple only, shown only if present.
   Sharing a podcast always uses the SAAD link (saadShareUrl in
   deep-link-url.js): it opens the installed app directly, and without the
   app the landing page offers the download. No RSS feed link is offered
   for copying/sharing (Ahmed, 2026-12-22); the feed itself stays internal
   for playback. */
export function distributionLinks(show={}){
  const out=[];
  if(/^https:\/\//.test(show.spotifyUrl||""))out.push({id:"spotify",label:"Spotify",url:show.spotifyUrl});
  if(/^https:\/\//.test(show.applePodcastsUrl||""))out.push({id:"apple",label:"Apple Podcasts",url:show.applePodcastsUrl});
  return out;
}
