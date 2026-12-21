// SAAD web app route: app.safaqatkitabiya.com/app/ serves the exact same
// www/ app that ships inside the APK, straight from main, so Ahmed can test
// every fix on the web before any APK is built. The landing page stays at /
// and every other path keeps its current static behaviour via ASSETS.
const APP_PREFIX = "/app";
const WWW_SOURCE =
  "https://raw.githubusercontent.com/A1HMEDRASHAD/safaqat-app/main/www/";

const MIME_TYPES = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  ico: "image/x-icon",
  txt: "text/plain; charset=utf-8",
  woff: "font/woff",
  woff2: "font/woff2",
};

function mimeTypeFor(pathname) {
  const extension = pathname.split(".").pop().toLowerCase();
  return MIME_TYPES[extension] || "application/octet-stream";
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === APP_PREFIX) {
      url.pathname = APP_PREFIX + "/";
      return Response.redirect(url.toString(), 308);
    }

    if (!url.pathname.startsWith(APP_PREFIX + "/")) {
      return env.ASSETS.fetch(request);
    }

    let assetPath = decodeURIComponent(url.pathname.slice(APP_PREFIX.length + 1));
    if (assetPath === "" || assetPath.endsWith("/")) {
      assetPath += "index.html";
    }
    if (assetPath.includes("..")) {
      return new Response("Not found", { status: 404 });
    }

    const upstream = await fetch(WWW_SOURCE + assetPath, {
      headers: { "User-Agent": "SAAD-web-app-route" },
      cf: { cacheTtl: 0, cacheEverything: false },
    });

    if (!upstream.ok) {
      return new Response("Not found", { status: upstream.status });
    }

    const headers = new Headers();
    headers.set("Content-Type", mimeTypeFor(assetPath));
    // Ahmed tests fixes here before any APK: never serve a stale app.
    headers.set("Cache-Control", "no-cache, must-revalidate");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("X-Robots-Tag", "noindex");

    return new Response(upstream.body, { status: 200, headers });
  },
};
