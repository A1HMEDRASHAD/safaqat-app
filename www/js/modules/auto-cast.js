/* Task 8: Android Auto catalog sync + Google Cast picker (podcast only).
   Auto browse tree is fed from episodes the user already knows (current +
   queue); Cast routes come from the native guarded helper, so on devices
   without Google Play Services (Huawei) available=false and the button
   never appears. Cloud books are never synced or cast (Task 3). */
import { NativeAndroidBridge } from "../core/native-bridge.js";
import { isFeatureEnabled } from "../core/feature-flags.js";

export const CAST_MSG = {
  cast: "بث إلى جهاز",
  connecting: "جاري الاتصال…",
  connectedTo: "متصل بـ",
  disconnect: "قطع البث",
  needsInternet: "البث يتطلب إنترنت",
  noDevices: "لا توجد أجهزة بث قريبة",
  autoContinue: "أكمل الاستماع",
  autoLatest: "أحدث الحلقات",
  autoShows: "البرامج"
};

function bridgeAudioUrl(raw) {
  const clean = String(raw || "").trim();
  if (!clean || clean.startsWith("file:") || clean.startsWith("content:") || clean.includes("/podcast/audio")) return clean;
  return `https://api.safaqatkitabiya.com/podcast/audio?url=${encodeURIComponent(clean)}`;
}

let castState = { available: false, connected: false, deviceName: "" };

function enabled() {
  try {
    return isFeatureEnabled("FEATURE_ANDROID_AUTO_CAST")
      && typeof window !== "undefined"
      && window.Capacitor?.isNativePlatform?.() === true;
  } catch (_) { return false; }
}

function publish() {
  if (typeof window !== "undefined") {
    window.__SAAD_AUTO_CAST__ = { androidAuto: enabled(), cast: { ...castState } };
  }
}

export async function syncAutoCatalog(episodes = []) {
  if (!enabled()) return null;
  const items = (episodes || []).filter(Boolean).slice(0, 60).map((ep) => ({
    id: String(ep.id || ""),
    title: ep.title || "",
    showTitle: ep.podcastTitle || ep.showTitle || "",
    author: ep.author || "",
    audioUrl: ep.audioUrl || ep.streamUrl || ep.enclosureUrl
      ? bridgeAudioUrl(ep.audioUrl || ep.streamUrl || ep.enclosureUrl) : "",
    coverUrl: ep.artwork || ep.coverUrl || "",
    positionMs: Math.round(Number(ep.positionMs ?? (Number(ep.currentTime || 0) * 1000)) || 0)
  })).filter((i) => i.id && i.audioUrl && !i.audioUrl.startsWith("file:") && !i.audioUrl.startsWith("content:"));
  if (!items.length) return null;
  return NativeAndroidBridge.podcastSyncAutoCatalog(items).catch(() => null);
}

export async function refreshCastState() {
  if (!enabled()) { castState = { available: false, connected: false, deviceName: "" }; publish(); return castState; }
  const st = await NativeAndroidBridge.podcastCastStatus().catch(() => null);
  if (st) castState = { available: Boolean(st.available), connected: Boolean(st.connected), deviceName: st.deviceName || "" };
  publish();
  return castState;
}

export function castHealth() { return { androidAuto: enabled(), cast: { ...castState } }; }

/* Reveal the player Cast pill only when Cast is actually available. */
export async function revealCastButton(root = document) {
  const btn = root.querySelector?.("#btn-ep-cast");
  if (!btn) return;
  const st = await refreshCastState();
  btn.classList.toggle("hidden", !st.available);
  btn.classList.toggle("active", st.connected);
  const label = btn.querySelector("span");
  if (label) label.textContent = st.connected && st.deviceName
    ? `${CAST_MSG.connectedTo} ${st.deviceName}` : CAST_MSG.cast;
}

export async function openCastPicker(ctx) {
  const st = await refreshCastState();
  if (!st.available) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    ctx?.showToast?.(CAST_MSG.needsInternet, "danger"); return;
  }
  if (st.connected) {
    await NativeAndroidBridge.podcastCastDisconnect().catch(() => {});
    await refreshCastState();
    ctx?.showToast?.(CAST_MSG.disconnect, "success");
    revealCastButton().catch(() => {});
    return;
  }
  const res = await NativeAndroidBridge.podcastCastRoutes().catch(() => null);
  const routes = res?.routes || [];
  if (!routes.length) { ctx?.showToast?.(CAST_MSG.noDevices, "danger"); return; }
  const overlay = document.createElement("div");
  overlay.className = "saad-cast-picker";
  overlay.setAttribute("role", "dialog");
  overlay.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.45);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)";
  const sheet = document.createElement("div");
  sheet.className = "glass-surface";
  sheet.style.cssText = "width:min(480px,100%);max-height:60dvh;overflow:auto;border-radius:24px 24px 0 0;padding:18px 18px calc(18px + var(--safe-bottom,0px));background:var(--glass-bg,var(--sfq-surface-raised,#1f1619));backdrop-filter:blur(24px) saturate(1.4);-webkit-backdrop-filter:blur(24px) saturate(1.4);border:1px solid var(--glass-border,var(--sfq-border,rgba(245,236,230,.18)));color:var(--sfq-ink,var(--text-primary,#f5ece6))";
  const closeOverlay = () => {
    document.removeEventListener("keydown", onKey);
    overlay.remove();
  };
  const onKey = (ev) => { if (ev.key === "Escape") closeOverlay(); };
  document.addEventListener("keydown", onKey);
  const title = document.createElement("strong");
  title.textContent = CAST_MSG.cast;
  sheet.appendChild(title);
  for (const route of routes) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn btn-ghost btn-block";
    b.textContent = route.name || CAST_MSG.cast;
    b.style.cssText = "display:flex;justify-content:flex-start;width:100%;min-height:48px;margin-top:10px;border-radius:14px;text-align:start;padding:0 14px";
    b.addEventListener("click", async () => {
      const origLabel = b.textContent;
      b.disabled = true;
      b.textContent = CAST_MSG.connecting;
      const sel = await NativeAndroidBridge.podcastCastSelectRoute(route.id).catch(() => null);
      if (!sel || sel.selected === false) {
        b.disabled = false;
        b.textContent = origLabel;
        ctx?.showToast?.(CAST_MSG.noDevices, "danger");
        return;
      }
      closeOverlay();
      setTimeout(() => revealCastButton().catch(() => {}), 1500);
    });
    sheet.appendChild(b);
  }
  overlay.appendChild(sheet);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) closeOverlay(); });
  document.body.appendChild(overlay);
}
