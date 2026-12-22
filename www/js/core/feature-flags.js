/* SAAD core — FeatureFlags (Task 1/12). One switch per task; only task 1 is
   on. Test overrides persist in localStorage without touching defaults. */

export const FEATURE_FLAGS = Object.freeze({
  task01CoreBridge: true,
  task02: true,
  FEATURE_NATIVE_FEEL: true,
  task03: true,
  task04: true,
  FEATURE_READER_ERGONOMICS: true,
  task05: true,
  FEATURE_FILE_GATEWAYS: true,
  task06: true,
  FEATURE_APP_LINKS_SHORTCUTS: true,
  task07: true,
  FEATURE_NATIVE_PODCAST: true,
  task08: true,
  FEATURE_ANDROID_AUTO_CAST: true,
  task09: true,
  FEATURE_WORKMANAGER_STORAGE: true,
  task10: true,
  FEATURE_STATS_AND_WIDGETS: true,
  task11: true,
  FEATURE_BIOMETRIC_PRIVACY: true,
  task12: true,
  FEATURE_SYSTEM_TOUCHES: true,
  FEATURE_OPTIONAL_PREFS: true,
  FEATURE_CLOUDFLARE_SHIELD_RSS: true,
  FEATURE_PODCAST_INDEX_OPML: true,
  FEATURE_GOOGLE_DRIVE_SYNC: true
});

const OVERRIDE_KEY = "saad_feature_flag_overrides_v1";

function readOverrides() {
  try {
    const raw = globalThis.localStorage?.getItem(OVERRIDE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

export function isFeatureEnabled(flagName) {
  if (!(flagName in FEATURE_FLAGS)) return false;
  const overrides = readOverrides();
  return flagName in overrides ? Boolean(overrides[flagName]) : FEATURE_FLAGS[flagName];
}

export function setFeatureOverride(flagName, enabled) {
  if (!(flagName in FEATURE_FLAGS)) return false;
  try {
    const overrides = readOverrides();
    if (enabled == null) delete overrides[flagName];
    else overrides[flagName] = Boolean(enabled);
    globalThis.localStorage?.setItem(OVERRIDE_KEY, JSON.stringify(overrides));
    return true;
  } catch (_) {
    return false;
  }
}

export function activeFlags() {
  return Object.keys(FEATURE_FLAGS).filter((name) => isFeatureEnabled(name));
}
