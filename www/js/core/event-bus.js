/* SAAD core — AppEventBus (Task 1/12). Internal radio station linking all
   app parts without direct coupling. Listener errors are isolated. */

export const APP_EVENTS = Object.freeze({
  APP_READY: "app:ready",
  READER_OPENED: "reader:opened",
  READER_CLOSED: "reader:closed",
  READING_PROGRESS_UPDATED: "reader:progress",
  PODCAST_STATE_CHANGED: "podcast:state",
  PODCAST_PROGRESS_UPDATED: "podcast:progress",
  QUOTE_SAVED: "quote:saved",
  STATS_UPDATED: "stats:updated",
  CATALOG_UPDATED: "catalog:updated",
  CONNECTIVITY_CHANGED: "connectivity:changed",
  NATIVE_BRIDGE_READY: "native:bridge-ready",
  NATIVE_EVENT_RECEIVED: "native:event",
  LOCALE_CHANGED: "locale:changed",
  BACK_PRESSED: "navigation:back-pressed",
  WINDOW_INSETS_CHANGED: "native:window-insets",
  SYSTEM_THEME_CHANGED: "native:system-theme",
  APP_LOCKED: "security:locked",
  APP_UNLOCKED: "security:unlocked"
});

const listeners = new Map(); // eventName -> Set<{handler, once}>
const lastPayloads = new Map();
const recentEvents = [];
const MAX_RECENT = 50;

export const AppEventBus = {
  on(eventName, handler) {
    if (typeof handler !== "function") return () => {};
    if (!listeners.has(eventName)) listeners.set(eventName, new Set());
    const entry = { handler, once: false };
    listeners.get(eventName).add(entry);
    return () => listeners.get(eventName)?.delete(entry);
  },
  once(eventName, handler) {
    if (typeof handler !== "function") return () => {};
    if (!listeners.has(eventName)) listeners.set(eventName, new Set());
    const entry = { handler, once: true };
    listeners.get(eventName).add(entry);
    return () => listeners.get(eventName)?.delete(entry);
  },
  emit(eventName, payload) {
    lastPayloads.set(eventName, payload);
    recentEvents.push({ event: eventName, at: Date.now() });
    if (recentEvents.length > MAX_RECENT) recentEvents.shift();
    const set = listeners.get(eventName);
    if (!set) return 0;
    let delivered = 0;
    for (const entry of [...set]) {
      if (entry.once) set.delete(entry);
      try {
        entry.handler(payload);
        delivered += 1;
      } catch (_) {
        /* isolate: one feature's error never drops the rest */
      }
    }
    return delivered;
  },
  getLastPayload(eventName) {
    return lastPayloads.has(eventName) ? lastPayloads.get(eventName) : null;
  },
  listenerCount() {
    let n = 0;
    for (const set of listeners.values()) n += set.size;
    return n;
  },
  recentEvents() {
    return [...recentEvents];
  }
};
