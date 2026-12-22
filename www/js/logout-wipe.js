/* Ahmed 2026-12-22: signing out returns the app to brand-new.
   Everything belonging to the previous account is erased locally:
   biometric lock + credential markers, progress/library/subscriptions,
   downloaded cloud books & podcast episodes, imported local books,
   trusted-device/TOTP sessions, personal preferences, widget/auto
   snapshots and reminders. A different account signing in afterwards
   must find no trace of the previous one.
   Kept (not personal): UI language, theme, and the anonymous device id
   used for the subscription device limit. */
const KEEP_KEYS = new Set(["saad-lang", "saad_theme_v1", "saad_device_id_v3"]);

/* Ahmed 2026-12-22: podcast kept playing after logout. Playback stops
   FIRST, before sign-out/wipe: native Media3 service, web <audio>,
   and the system media session. No sound may survive logout. */
export async function stopPlaybackForLogout() {
  try { window.dispatchEvent(new CustomEvent("saad:logout-stop-playback")); } catch (_) {}
  try {
    document.querySelectorAll("audio, video").forEach((el) => {
      try { el.pause(); el.removeAttribute("src"); el.load(); } catch (_) {}
    });
  } catch (_) {}
  try {
    if ("mediaSession" in navigator) {
      navigator.mediaSession.playbackState = "none";
      navigator.mediaSession.metadata = null;
      for (const a of ["play","pause","stop","seekbackward","seekforward","previoustrack","nexttrack","seekto"]) {
        try { navigator.mediaSession.setActionHandler(a, null); } catch (_) {}
      }
    }
  } catch (_) {}
  try {
    const native = window.Capacitor?.Plugins?.SaadNative;
    if (native?.podcastStop) {
      await Promise.race([
        native.podcastStop().catch(() => {}),
        new Promise((res) => setTimeout(res, 1500)),
      ]);
    }
  } catch (_) {}
}

export async function wipeLocalAccountData() {
  await stopPlaybackForLogout();
  // Native side first: filesDir downloads/local books, widget & auto
  // snapshots, reminder/security/drive prefs, WorkManager chains.
  try {
    const native = window.Capacitor?.Plugins?.SaadNative;
    if (native?.wipeAccountData) await native.wipeAccountData();
  } catch (_) {}
  try {
    const kept = {};
    for (const k of KEEP_KEYS) {
      const v = localStorage.getItem(k);
      if (v !== null) kept[k] = v;
    }
    localStorage.clear();
    for (const [k, v] of Object.entries(kept)) localStorage.setItem(k, v);
    localStorage.setItem("saad_explicit_logout_v1", "1");
  } catch (_) {}
  try { sessionStorage.clear(); } catch (_) {}
  // IndexedDB: the isolated vault (local/offline books & episodes) and
  // any other app database. Firebase Auth persistence is recreated on
  // the next sign-in.
  try {
    const names = new Set(["saad_vault_v3"]);
    if (indexedDB.databases) {
      for (const d of await indexedDB.databases().catch(() => [])) {
        if (d?.name) names.add(d.name);
      }
    }
    await Promise.all([...names].map((name) => new Promise((resolve) => {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
      setTimeout(resolve, 2500);
    })));
  } catch (_) {}
  try {
    if (window.caches?.keys) {
      for (const k of await caches.keys()) await caches.delete(k);
    }
  } catch (_) {}
}
