/* SAAD core — UnifiedContentItem (Task 1/12). Single shape for any item
   moving inside the app: cloud book, local file, podcast episode/show, article. */

export const CONTENT_TYPES = Object.freeze(["book", "podcast_episode", "podcast_show", "article"]);
export const CONTENT_ORIGINS = Object.freeze(["safaqat_cloud", "local_device", "external"]);
export const FILE_FORMATS = Object.freeze(["pdf", "epub", "audio"]);

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function str(v) {
  return v == null ? "" : String(v);
}

export function normalizeContentItem(rawItem = {}, origin) {
  const raw = rawItem && typeof rawItem === "object" ? rawItem : {};
  const resolvedOrigin = CONTENT_ORIGINS.includes(origin)
    ? origin
    : CONTENT_ORIGINS.includes(raw.origin)
      ? raw.origin
      : raw.isLocal || raw.source === "local"
        ? "local_device"
        : "safaqat_cloud";
  const type = CONTENT_TYPES.includes(raw.type) ? raw.type : "book";
  const formatRaw = str(raw.fileFormat || raw.format).toLowerCase();
  const fileFormat = FILE_FORMATS.includes(formatRaw)
    ? formatRaw
    : type.startsWith("podcast")
      ? "audio"
      : "pdf";
  const p = raw.progress && typeof raw.progress === "object" ? raw.progress : {};
  const current = num(p.current ?? raw.currentPage ?? raw.lastPage ?? raw.currentTime, 0);
  const total = num(p.total ?? raw.totalPages ?? raw.duration, 0);
  const percent =
    p.percent != null || raw.progressPercent != null
      ? Math.min(100, Math.max(0, num(p.percent ?? raw.progressPercent)))
      : total > 0
        ? Math.min(100, Math.max(0, (current / total) * 100))
        : 0;
  return Object.freeze({
    id: str(raw.id || raw.bookId || raw.episodeId || raw.showId),
    type,
    origin: resolvedOrigin,
    title: str(raw.title || raw.name),
    authorOrHost: str(raw.authorOrHost || raw.authorName || raw.author || raw.host || raw.hostName),
    coverUrl: str(raw.coverUrl || raw.coverDataUrl || raw.cover || raw.imageUrl),
    fileFormat,
    progress: Object.freeze({
      current,
      total,
      percent,
      updatedAt: num(p.updatedAt ?? raw.updatedAtMs ?? raw.updatedAt, 0) || null
    }),
    securityPolicy: resolvedOrigin === "safaqat_cloud" ? "strict_cloud" : "standard"
  });
}

export function isCloudProtected(item) {
  return Boolean(item) && item.origin === "safaqat_cloud" && item.securityPolicy === "strict_cloud";
}

export function validateContentItem(item) {
  const errors = [];
  if (!item || typeof item !== "object") return { valid: false, errors: ["item is not an object"] };
  if (!item.id) errors.push("id is required");
  if (!CONTENT_TYPES.includes(item.type)) errors.push(`invalid type: ${item.type}`);
  if (!CONTENT_ORIGINS.includes(item.origin)) errors.push(`invalid origin: ${item.origin}`);
  if (!FILE_FORMATS.includes(item.fileFormat)) errors.push(`invalid fileFormat: ${item.fileFormat}`);
  const expected = item.origin === "safaqat_cloud" ? "strict_cloud" : "standard";
  if (item.securityPolicy !== expected) errors.push(`securityPolicy must be ${expected}`);
  const p = item.progress;
  if (!p || typeof p !== "object") errors.push("progress is required");
  else if (!(p.percent >= 0 && p.percent <= 100)) errors.push("progress.percent out of range");
  return { valid: errors.length === 0, errors };
}
