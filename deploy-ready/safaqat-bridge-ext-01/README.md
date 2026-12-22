# Ext-01 bridge deploy-ready (not deployed)
Shield already live: /catalog/books.json + /catalog/public.json from R2, ETag, Cache-Control.
RSS: import podcast-rss.mjs in safaqat-bridge _worker.js, route GET /rss/podcast/:slug.xml
from SAAD-owned shows data, set PODCAST_OWNER_EMAIL. Submit that URL to Spotify for
Creators / Apple Podcasts Connect only for a SAAD-owned show (external shows keep theirs).
Audio must support HEAD + Accept-Ranges (R2 does). No book file keys in any snapshot.
