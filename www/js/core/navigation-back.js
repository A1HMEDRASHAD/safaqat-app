/* SAAD Task 2/12 — Smart Back Stack. Priority: modal/search > reader/podcast
   > subpage/tab > double-press exit toast on the home tab only. */
import { AppEventBus, APP_EVENTS } from "./event-bus.js";

let lastExitPress = 0;
let started = false;

export function initNavigationBack({ navigate, goBack, parseRoute, showToast, exitApp, closeSheet }) {
  if (started) return;
  started = true;
  AppEventBus.on(APP_EVENTS.BACK_PRESSED, () => {
    const sheet = document.querySelector("#sheet-root:not(.hidden), .sheet-root:not(.hidden)");
    const searchOpen = parseRoute().page === "search";
    if (sheet && typeof closeSheet === "function") { closeSheet(); return; }
    if (searchOpen) { goBack("discover"); return; }
    const reader = document.querySelector("#reader-root:not(.hidden), .reader-root:not(.hidden)");
    if (reader) { document.querySelector("#btn-reader-close, #btn-reader-cancel-load, [data-reader-close], .reader-close-btn")?.click(); if (!document.querySelector("#reader-root:not(.hidden)")) return; goBack("discover"); return; }
    const podcastFull = document.querySelector(".pod-player-sheet, .podcast-full-player:not(.hidden), .podcast-player-full:not(.hidden)");
    if (podcastFull) { const c=podcastFull.querySelector("#btn-toggle-drive-mode, [data-podcast-close], .podcast-close-btn"); if(c){c.click();return;} }
    const route = parseRoute();
    if (route.page !== "discover" || route.id) { goBack("discover"); return; }
    const now = Date.now();
    if (now - lastExitPress < 2000) { exitApp?.(); return; }
    lastExitPress = now;
    showToast?.("اضغط مرة أخرى للخروج", "default");
  });
}
