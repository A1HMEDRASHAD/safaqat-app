/* Ext-02 global podcasts via bridge (Podcast Index keys never in APK).
   Every show/episode is origin:'external' — never touches cloud shield.
   If bridge keys are not configured yet (503 service_not_configured),
   callers fall back to the existing iTunes directory + OPML keeps working. */
import { normalizeContentItem } from "../core/content-model.js";
const state = { bridgeReady: null, lastCode: null };
function publish() {
  if (typeof window !== "undefined") window.__SAAD_GLOBAL_PODCASTS__ = { ...state, opmlEngineReady: true };
}
publish();
async function bridgeGet(origin, path, params = {}) {
  const qs = new URLSearchParams(params);
  const res = await fetch(`${origin}/api/podcasts/global/${path}?${qs}`, { headers: { Accept: "application/json" } });
  const data = await res.json().catch(() => null);
  state.bridgeReady = res.ok && data?.ok !== false;
  state.lastCode = data?.code || (res.ok ? "ok" : `http_${res.status}`);
  publish();
  if (!res.ok || data?.ok === false) {
    const err = new Error(data?.code || `http_${res.status}`); err.code = data?.code || ""; throw err;
  }
  return data;
}
export function normalizeGlobalShow(s = {}) {
  const show = {
    id: String(s.id || (s.feedId ? `pi-${s.feedId}` : "")), feedId: s.feedId || null,
    title: String(s.title || "Podcast"), author: String(s.author || ""),
    artwork: String(s.coverUrl || s.artwork || ""), feedUrl: String(s.feedUrl || ""),
    genre: Array.isArray(s.categories) ? String(s.categories[0] || "Podcast") : String(s.genre || "Podcast"),
    description: String(s.description || ""), language: String(s.language || ""),
    trackCount: Number(s.episodeCount || s.trackCount || 0), origin: "external",
    spotifyUrl: s.spotifyUrl || "", applePodcastsUrl: s.applePodcastsUrl || ""
  };
  normalizeContentItem({ ...show, type: "podcast_show" }, "external");
  return show;
}
export function normalizeGlobalEpisode(e = {}, show = {}) {
  const ep = {
    id: String(e.id || ""), podcastId: String(e.showId || show.id || ""),
    podcastTitle: String(e.showTitle || show.title || ""), title: String(e.title || ""),
    author: String(e.author || show.author || ""), description: String(e.description || ""),
    artwork: String(e.coverUrl || e.artwork || show.artwork || ""), audioUrl: String(e.audioUrl || ""),
    feedUrl: String(show.feedUrl || e.feedUrl || ""), durationSec: Number(e.durationSec || 0),
    sizeBytes: Number(e.audioSizeBytes || 0), pubDateMs: Date.parse(e.publishedAt || "") || Number(e.pubDateMs || 0),
    origin: "external"
  };
  normalizeContentItem({ ...ep, type: "podcast_episode" }, "external");
  return ep;
}
export async function searchGlobalViaBridge(origin, q, { lang = "all", max = 20 } = {}) {
  const data = await bridgeGet(origin, "search", { q, lang, max: String(max) });
  return (data.results || []).map(normalizeGlobalShow).filter((s) => s.feedUrl);
}
export async function trendingViaBridge(origin, { lang = "ar", max = 15 } = {}) {
  const data = await bridgeGet(origin, "trending", { lang, max: String(max) });
  return (data.results || []).map(normalizeGlobalShow).filter((s) => s.feedUrl);
}
export async function episodesViaBridge(origin, show, { max = 30 } = {}) {
  const params = { max: String(max) };
  if (show.feedId) params.feedId = String(show.feedId);
  if (show.feedUrl) params.feedUrl = show.feedUrl;
  const data = await bridgeGet(origin, "episodes", params);
  return (data.results || []).map((e) => normalizeGlobalEpisode(e, show)).filter((e) => e.audioUrl);
}
export async function resolveFeedViaBridge(origin, url) {
  const data = await bridgeGet(origin, "resolve-feed", { url });
  return { show: normalizeGlobalShow(data.show || {}),
    episodes: (data.episodes || []).map((e) => normalizeGlobalEpisode(e, data.show || {})).filter((e) => e.audioUrl) };
}
export function globalPodcastHealth(subsCount = 0) {
  return { globalPodcastSubsCount: subsCount, podcastIndexBridgeReady: state.bridgeReady, opmlEngineReady: true };
}
