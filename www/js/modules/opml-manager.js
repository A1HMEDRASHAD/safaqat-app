/* Ext-02 OPML 1.0/2.0 import/export. Pure, offline, no innerHTML.
   Tokenizer (not DOMParser) so the exact same code is verified in Node. */
export const OPML_MAX_SUBS = 300;
const PRIVATE_HOST = /^(localhost|.*\.(local|internal)|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|::1|fc[0-9a-f]{2}:.*|fd[0-9a-f]{2}:.*)$/i;
export function isSafeFeedUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    return u.protocol === "https:" && !PRIVATE_HOST.test(u.hostname) && !u.username && !u.password;
  } catch (_) { return false; }
}
export function normalizeFeedUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    u.hostname = u.hostname.toLowerCase();
    u.hash = "";
    return u.toString().replace(/\/+$/, "");
  } catch (_) { return String(raw || "").trim().toLowerCase().replace(/\/+$/, ""); }
}
export function escapeXml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");
}
function decodeEntities(s) {
  return String(s || "").replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (m, e) => {
    if (e === "amp") return "&"; if (e === "lt") return "<"; if (e === "gt") return ">";
    if (e === "quot") return '"'; if (e === "apos") return "'";
    const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
  });
}
function parseAttrs(tagBody) {
  const attrs = {};
  const re = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m; while ((m = re.exec(tagBody))) attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? "");
  return attrs;
}
export function parseOpmlXml(xmlText) {
  const text = String(xmlText || "");
  if (!/<opml[\s>]/i.test(text) || /<!ENTITY/i.test(text)) {
    return { ok: false, code: "invalid_opml", subscriptions: [], rejected: 0 };
  }
  const subs = [], seen = new Set(), stack = [];
  let rejected = 0;
  const tagRe = /<(\/?)outline\b([^>]*?)(\/?)>/gi;
  let m;
  while ((m = tagRe.exec(text))) {
    const closing = m[1] === "/", selfClose = m[3] === "/" || /\/\s*$/.test(m[2]);
    if (closing) { stack.pop(); continue; }
    const a = parseAttrs(m[2]);
    const feedUrl = (a.xmlurl || "").trim();
    const title = (a.title || a.text || "").trim();
    if (feedUrl) {
      if (!isSafeFeedUrl(feedUrl)) { rejected++; }
      else {
        const key = normalizeFeedUrl(feedUrl);
        if (!seen.has(key) && subs.length < OPML_MAX_SUBS) {
          seen.add(key);
          let host = ""; try { host = new URL(feedUrl).hostname; } catch (_) {}
          subs.push({ title: title || host || "Podcast", feedUrl, siteUrl: isSafeFeedUrl(a.htmlurl) ? a.htmlurl : "",
            folderCategory: stack.filter(Boolean).join(" / "), origin: "external" });
        } else if (seen.has(key)) rejected++;
      }
      if (!selfClose) stack.push("");
    } else if (!selfClose) stack.push(title);
  }
  return { ok: subs.length > 0, code: subs.length ? "ok" : "no_valid_feeds", subscriptions: subs, rejected };
}
export function generateOpmlXml(subscriptions = [], now = new Date()) {
  const seen = new Set(), lines = [];
  for (const p of subscriptions) {
    const feedUrl = String(p?.feedUrl || p?.xmlUrl || "").trim();
    if (!isSafeFeedUrl(feedUrl)) continue;
    const key = normalizeFeedUrl(feedUrl);
    if (seen.has(key)) continue; seen.add(key);
    const title = escapeXml(p.title || "Podcast");
    const html = isSafeFeedUrl(p.siteUrl || p.htmlUrl) ? ` htmlUrl="${escapeXml(p.siteUrl || p.htmlUrl)}"` : "";
    lines.push(`    <outline type="rss" text="${title}" title="${title}" xmlUrl="${escapeXml(feedUrl)}"${html} />`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head>\n    <title>SAAD Podcast Subscriptions</title>\n    <dateCreated>${now.toUTCString()}</dateCreated>\n  </head>\n  <body>\n${lines.join("\n")}\n  </body>\n</opml>\n`;
}
export function planOpmlImport(parsed, existingSubs = []) {
  const existing = new Set(existingSubs.map((p) => normalizeFeedUrl(p.feedUrl || "")));
  const fresh = [], already = [];
  for (const s of parsed?.subscriptions || []) (existing.has(normalizeFeedUrl(s.feedUrl)) ? already : fresh).push(s);
  return { fresh, already, rejected: parsed?.rejected || 0, total: (parsed?.subscriptions || []).length };
}
