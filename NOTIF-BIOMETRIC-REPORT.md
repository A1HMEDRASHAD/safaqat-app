# SAAD — Notification Image+Link & Biometric Gate Fix Report

**Target:** `A1HMEDRASHAD/safaqat-app`, branch `feat/new-version` (1.4.2 trial working tree; **no commit, push, branch, merge, or APK**).  
**Reviewer:** Nazli.  
**Scope:** Surgical working-tree edits only, preserving all pre-existing uncommitted audit edits. Cloud-book shield, podcast engine, widgets, and downloads are untouched (notification IDs isolated).

---

## 1. Root Causes

### Problem 1 — Kontrol notifications: image missing/unclear & link not opening
1. **Foreground display dropped image and link:** In `www/js/native-bridge.js`, `pushNotificationReceived` re-displayed incoming FCM messages via `LocalNotifications.schedule` with only `{ route }` in `extra` (defaulting to `podcast?tab=inbox`) — no image URL and no external link.
2. **External HTTPS links & `data.link` ignored on tap:** `pushNotificationActionPerformed` only read `data.url` (ignoring `data.link`) and passed it through `DeepLinksBridge.parseAppUrlToRoute`, which returns `""` for external HTTPS links (such as update/release links), causing taps to do nothing.
3. **Local notification tap ignored `link`:** `localNotificationActionPerformed` only inspected `ev.notification.extra.route`.
4. **No native rich-notification or external-URL bridge methods:** `SaadNativePlugin` lacked a method to fetch an HTTPS image off the main thread and render `BigPictureStyle` on `saad_general_updates`, a method to consume a cold-start notification tap intent once, and an HTTPS-only `ACTION_VIEW` external launcher.
5. **Cold-start lock race:** `NotificationsBridge.init` ran without awaiting `BiometricPrivacy.refreshStatus()`, so a pending notification target could fire before `isLocked()` reflected the native Task 11 lock veil.

### Problem 2 — Disconnected biometric toggle & incomplete fateful-action gate
1. **Two disconnected biometric toggles:** Task 11 native lock (`www/js/modules/biometric-privacy.js`, `NativeAndroidBridge.security*`) did not update `Store.prefs.appBiometricLock` or `saad_bio_cred_v2_app`. Meanwhile `www/js/totp-ui.js` and `www/js/settings-engine.js` only read/wrote the WebAuthn pref + credential (and `totp-ui.js` disabled biometric without proof of ownership and without calling native `securitySetBiometricLock`).
2. **Split-bundle sync gap:** `scripts/build-native-bundle.mjs` bundles `app.bundle.js` and `totp-ui.js` separately, so in-memory `Store.prefs` changes in one bundle were invisible to the other.
3. **Double-prompt risk once synced:** `www/js/app.js` `enforceBiometricLockIfNeeded()` and `initBiometricRelockListeners()` would prompt WebAuthn/native biometric a second time on top of Task 11's native veil if both were enabled simultaneously.
4. **Ungated fateful actions:** `change_email`, `change_password`, and `revoke_device` ran with no biometric/2FA/re-auth gate. `disable_totp` and `regenerate_recovery_codes` skipped biometric when biometric was enabled. `delete_account` only checked the disconnected WebAuthn pref and had no fresh TOTP fallback when biometric was off and 2FA was enabled.

---

## 2. Files Changed

- **[scripts/configure-android.mjs](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/scripts/configure-android.mjs)**
  - `SaadNotificationChannels`: added `GENERAL = "saad_general_updates"` (`IMPORTANCE_HIGH`, vibration enabled) + `saad_general_channel` strings in `values`, `values-ar`, `values-en`, `values-tr`.
  - `SaadNativePlugin`:
    - Added `openExternalUrl` (`ACTION_VIEW` + `CATEGORY_BROWSABLE`, **HTTPS only**, `try/catch` guarded, returns `{ opened: false, reason }` with no crash; does **not** suppress biometric relock).
    - Added `showRichNotification` (off-main-thread HTTPS image download with post-redirect HTTPS check, 5s connect / 7s read timeout, 4 MB cap, `image/*` or `application/octet-stream` + `BitmapFactory` bounds validation, downsampled `<= 1024px` `ARGB_8888`, `BigPictureStyle` + `.bigLargeIcon((Bitmap) null)` + large icon thumbnail, `BigTextStyle` fallback when image absent/fails, channel `saad_general_updates`, small icon `ic_stat_saad`, `PendingIntent` with `ACTION_OPEN_NOTIFICATION` + `saad_notif_route`/`saad_notif_link`/`saad_notif_id` extras, unique ID base `>= 20000` so no collision with podcast `1001`/`4109`, reminder `8300`/`9300`, or downloads `9400..10149`).
    - Added `consumePendingNotificationTarget` (consumed once, returns `{ hasTarget: false }` after).
    - Updated `handleIntentFromActivity` to capture `ACTION_OPEN_NOTIFICATION` / notification extras, strip them immediately so rotation/recreation never replays them, queue in `pendingNotificationTarget` on cold start or while locked, and emit `notificationTapped` on `nativeEvent` when warm and unlocked.
- **[www/js/native-bridge.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/native-bridge.js)**
  - Exported `safeExternalHttpsUrl`, `extractNotificationImageUrl`, `resolveNotificationTarget`, `generateGeneralNotifId`.
  - Hardened `sanitizeInternalRoute` (blocks leading `//`, control chars, schemes, and `..` before stripping leading slashes).
  - Updated `resolveNotificationTarget` priority: `data.route` -> `bookId` -> `episodeId` -> `podcastId` -> `data.url` -> `data.link`; internal paths (`/book/..`), `saad://`, and `safaqatkitabiya.com`/`app.safaqatkitabiya.com` resolve internally; other HTTPS URLs (including `api.safaqatkitabiya.com/public/apk/...` and `.apk`/`.aab` links) resolve externally; dangerous/non-HTTPS schemes (`javascript:`, `file:`, `intent:`, `data:`, `content:`, `vbscript:`, `http:`, `//evil`) are rejected (`{ kind: "none" }`).
  - Kept `DeepLinksBridge.parseAppUrlToRoute` untouched to preserve existing deep-link hardening tests.
  - Updated `NotificationsBridge.showLocal` to prefer `SaadNative.showRichNotification` and fall back to `LocalNotifications.schedule` with sanitized `{ route, link }` in `extra`.
  - Added `NotificationsBridge.openExternalUrl` with honest Arabic toast fallback.
  - Unified `localNotificationActionPerformed`, `pushNotificationActionPerformed`, `nativeEvent` (`notificationTapped`), and cold-start `consumePendingNotificationTarget()` through one `dispatchTarget` wrapped in `window.SaadBiometricPrivacy.gateAfterUnlock`.
  - Channel id (`saad_general_updates`), topics (`saad_all`, `new_books`, `app_updates`), and permission flow are unchanged.
- **[www/js/fateful-gate.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/fateful-gate.js)** *(new shared, zero-CDN module)*
  - `isBiometricLockEnabled`: checks native `securityGetStatus().biometricLockEnabled` first on Android, falls back to `appBiometricLock && hasCredential("app")` on web/non-native.
  - `setUnifiedBiometricLock`: single optional toggle requiring proof of ownership on **both** enable and disable; cancel/error leaves state unchanged with honest Arabic message; syncs native lock, `saad_bio_cred_v2_app`, `saad_local_prefs_v3`, Firestore prefs (via `updatePreferences`), and dispatches `saad:biometric-pref-changed` for cross-bundle sync.
  - `resolveFatefulGateMode` & `requireFatefulActionGate`: unified fateful-action gate using existing glass overlay style (no new screens, no `alert`/`prompt`/`confirm`, no `X-Totp-Session` reuse, `remember: false`).
- **[www/js/modules/biometric-privacy.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/modules/biometric-privacy.js)**
  - Uses `setUnifiedBiometricLock` on `#saad-sec-lock` with honest cancel/not-enrolled/success toasts.
  - On `biometricAutoDisabled`, clears `saad_bio_cred_v2_app` and sets `appBiometricLock: false` so removed device locks never leave stale lockout state.
  - Listens to `saad:biometric-pref-changed` to refresh/rerender; exposes gate helpers on `window.SaadBiometricPrivacy`.
- **[www/js/totp-ui.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/totp-ui.js)**
  - Uses `isBiometricLockEnabled` and `setUnifiedBiometricLock` for `#se-bio` and optional `suggestBiometrics`.
  - Applies `requireFatefulActionGate` to `change_email`, `change_password`, `disable_totp` (biometric gate first when enabled, then direct `/totp/disable` code submission so backup codes are never double-burned), and `regenerate_recovery_codes` (same backup-code-safe pattern).
- **[www/js/settings-engine.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/settings-engine.js)**
  - `openDeleteAccountSheet`: reads synced `isBiometricLockEnabled()` for UI hint; enforces order **typed «حذف» -> `requireFatefulActionGate` -> `deleteCurrentAccount` (password/Google re-auth + `/account/delete`) -> local cleanup**. Cancel/fail at any step aborts cleanly with honest Arabic toast.
  - `[data-revoke-device]`: runs `requireFatefulActionGate` after confirmation and before `BridgeClient.revokeDevice`. (Audit note: no separate "sign out all devices" action exists in the repo; only per-device revoke.)
- **[www/js/firebase-config.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/firebase-config.js)**
  - Added optional `alreadyReauthenticated = false` flag to `deleteCurrentAccount` so Google accounts don't get a duplicate popup after the fateful-action gate already completed Google re-auth; direct callers still enforce `reauthenticateCurrentUser(user, password)`.
- **[www/js/app.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/app.js)**
  - Wired `onToast` and `DeepLinksShortcuts.handleRoute` (falling back to `navigate`) into `NotificationsBridge.init`.
  - Awaited `BiometricPrivacy.refreshStatus()` before `NotificationsBridge.init()` to eliminate cold-start lock race.
  - Listens to `saad:biometric-pref-changed` to keep `Store.prefs.appBiometricLock` synced across bundles.
  - Updated `enforceBiometricLockIfNeeded()` and `initBiometricRelockListeners()` to respect Task 11 native lock status (no double BiometricPrompt on Android; auto-clears stale `appBiometricLock` if native reports disabled).
- **[www/locales/ar.json](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/locales/ar.json), [en.json](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/locales/en.json), [tr.json](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/locales/tr.json), [www/js/locales-en.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/locales-en.js)**
  - Added 53 new phrases with full ar/en/tr parity and regenerated runtime via `node scripts/verify-i18n.js --write-runtime`.
- **Tests:** Added [tests/notif-biometric-fix.test.mjs](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/tests/notif-biometric-fix.test.mjs) (8 tests). Updated hardcoded locale phrase counts (`3652` -> `3705`) in `tests/auto-cast-task08.test.mjs`, `tests/native-podcast-task07.test.mjs`, and `tests/workmanager-task09.test.mjs` to match the 53 added phrases (exact prior repo convention).

---

## 3. Fateful-Action Gate Matrix

| Biometric Lock | `/totp/status` | Auth Providers | Gate Decision | Behavior on Cancel / Fail |
|---|---|---|---|---|
| **Enabled** (native or WebAuthn) | Any (not required) | Any | `biometric` | Native `BiometricPrompt` (or WebAuthn on web) must pass; abort + Arabic message, no partial execution. |
| **Disabled** | `totpEnabled: true` or `enabled: true` | Any | `totp` | Fresh TOTP/backup code (or email backup code) via `/totp/verify` (`remember: false`, no `X-Totp-Session` reuse). For `disable_totp` and `regenerate_recovery_codes`, the endpoint itself verifies the fresh code so single-use backup codes are not consumed twice. Abort on cancel/fail. |
| **Disabled** | `enabled: false` | `password` or `google.com` | `reauth` | Fresh password or Google re-authentication must pass (`presetPassword` reused on delete-account form to avoid double prompt). Abort on cancel/fail. |
| **Disabled** | Network / server error | Any | `error` *(fail-closed)* | Aborted with honest Arabic connectivity message; never skips 2FA. |
| **Disabled** | `enabled: false` | None | `blocked` *(fail-closed)* | Aborted with honest Arabic message; never proceeds with nothing. |

**Actions gated:** `delete_account` (typed «حذف» -> gate -> re-auth -> `/account/delete`), `change_email`, `change_password`, `disable_totp`, `regenerate_recovery_codes`, `revoke_device`, and disabling biometric itself (`setUnifiedBiometricLock(false)` requires ownership proof on both native and web).  
**Optionality & lockout safety:** Biometric is strictly optional (toggle on/off anytime, suggestion banner dismisses via «لاحقاً»). Removing the device screen lock triggers native `biometricAutoDisabled`, which clears both `saad_bio_cred_v2_app` and `appBiometricLock`.

---

## 4. Verification Results

| Check | Baseline | After |
|---|---|---|
| `npm test` | **166 tests: 146 pass / 20 fail** | **174 tests: 154 pass / 20 fail** (+8 new tests passing, 0 regressions; same 20 pre-existing failures untouched) |
| `node scripts/verify-i18n.js` | Passing prior to edits | **OK — 0 failures, 0 Arabic leaks** (`en: 3756`, `tr: 3756`, `3697` synced phrases, `2608` fragments swept) |
| `node --check` on all modified JS/`.mjs` | Pass | **Pass (0 errors)** |
| Static Java verification (`SaadNotificationChannels.java`, `SaadNativePlugin.java`) | — | **Pass (0 errors)**: balanced braces/parens/brackets, 0 duplicate imports (97), 0 duplicate `@PluginMethod`s (91), no raw newlines in strings, no bad regex escapes |
| Security invariants (`fateful-gate.js`) | — | **Pass**: no `X-Totp-Session` header, no `remember: true`, no `alert`/`prompt`/`confirm`, no CDN imports |

---

## 5. What Still Needs Real-Device Testing (Ahmed's Phone)

1. **Foreground FCM rich notification:** Send a kontrol notification with a crisp `imageUrl` and external `https://` `url`/`link` while SAAD is open; verify `BigPictureStyle` image clarity (expanded + collapsed thumbnail), `ic_stat_saad` small icon, no collision with podcast/download/reminder notifications, and fallback display when `imageUrl` is unreachable or omitted.
2. **Notification tap handling (all 4 paths):** Warm tap & cold-start tap on native rich notification, fallback local notification, and background FCM notification — verify external HTTPS opens the browser, `data.link` works, internal `/book/...` / `bookId` navigates inside SAAD, and locked biometric veil defers tap until after unlock (and never replays on next launch).
3. **Background FCM image rendering:** Background notifications are system-rendered directly from the bridge FCM payload (`notification.image` / `android.notification.image`); verify image aspect ratio and clarity on Ahmed's Android launcher/shade.
4. **Unified biometric toggle & fateful-action prompts:** Enable/disable from both `#settings` (`#saad-sec-lock`) and `#security` (`#se-bio`), verify cancel leaves state unchanged, verify only **one** biometric prompt fires on cold start/relock, verify `delete_account` / `change_email` / `change_password` / `disable_totp` / `revoke_device` across all 3 states (biometric on, biometric off + TOTP on, biometric off + no TOTP).
5. **Android build/compile check:** `javac`, `gradle`, `node_modules`/`esbuild` (`npm run build:native-web`), and `android/` are not installed in this environment, so `configure-android.mjs` output was statically verified in memory only. Run `npm run android:sync` and compile with Gradle on CI/dev machine before shipping.

---

## 6. Honest Limits

- **Server-side bridge link filtering:** The bridge currently drops internal-path (`/book/..`) and `saad:` links server-side and forwards HTTPS links only. The app now handles HTTPS, `data.link`, internal paths, and `saad://` whenever delivered — fixing internal/deep links from kontrol still requires updating the bridge server-side if desired.
- **No "sign out all devices" feature:** Only single-device revoke (`BridgeClient.revokeDevice`) exists in the app today; no new screen or backend endpoint was invented.
- **No `javac`/Gradle/APK build run here:** No JDK, Gradle, `android/` dir, or `node_modules` in this workspace; static JS/Java checks passed, but real compilation and on-device testing remain mandatory before release.
- **Pre-existing 20 failing tests:** Unchanged from baseline (`146/20` -> `154/20`), not churned.
