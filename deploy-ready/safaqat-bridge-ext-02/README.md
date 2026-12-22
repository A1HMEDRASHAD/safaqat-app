# Ext-02 bridge deploy-ready (not deployed)
Live bridge untouched. To activate Podcast Index: register free at
https://api.podcastindex.org, set Cloudflare Secrets PODCAST_INDEX_API_KEY +
PODCAST_INDEX_API_SECRET on safaqat-bridge, import podcast-index.mjs in
_worker.js and route /api/podcasts/global/* to handleGlobalPodcasts.
Until then the app gets 503 service_not_configured and falls back to the
existing iTunes directory; OPML import/export works fully offline.
resolve-feed needs no keys (SSRF-hardened, audio-podcast only).
