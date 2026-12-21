# SAAD Deep Audit & Surgical Fix Report (`feat/new-version`, Trial 1.4.1)

**Repo:** `safaqat-app` (`feat/new-version`, HEAD `8a2cd63`)  
**Scope:** Full static audit + surgical working-tree fixes across `www/js/**`, `www/css/**`, `www/locales/**`, and `scripts/configure-android.mjs` (12 native tasks).  
**Git state:** Working-tree changes only — **no commits, no pushes, no new branches, no APK built, no `tests/` edited.**

---

## 1. Executive Summary & Honest Verdict

**Verdict: Not yet final-stable quality — strong Release Candidate after real-device validation.**

Before this audit, the branch carried multiple **shipping blockers** that would crash or silently break core flows on real Android phones:
1. Split `core-sync.js` ES module singleton (`?v=` query mismatch in `app.js`).
2. Hardware Back button permanently hijacked by hidden `#sheet-root[aria-modal="true"]`.
3. Widgets crashing on Android 7.0/7.1 (`java.nio.file.Files` / `.toPath()` API 26+ with `minSdkVersion = 24`).
4. Biometric lock broken on Android 10 (API 29 `IllegalArgumentException` in `androidx.biometric:1.1.0`).
5. Destructive `AndroidManifest.xml` idempotency regex deleting `<data android:mimeType="text/plain" />` from `ProcessTextAlias` on a 2nd run of `configure-android.mjs`.
6. Stray closing brace in `www/css/saad-redesign.css:2531-2532` breaking brace balance for lines 2533–2967.
7. Opaque solid-block widgets that vertically overflowed/clipped at default 4×2 size, plus dark-mode AA contrast failures across CSS, `system-touches.js`, and widgets.
8. 14 `e.currentTarget`-after-`await` bugs, stuck disabled buttons, ungated author verified badge in Settings, listener leak in `downloads-reminders-storage.js`, broken podcast volume-key guard on Android Media3, and 30 leaking Arabic UI fragments in `en`/`tr`.

All of the above are now **fixed surgically**. Because `node_modules` is not installed in this audit clone (so `npm run build:native-web` could not run `esbuild`), and because **no Gradle/APK build or physical-device run** was executed, this codebase still needs real-device QA before calling it final-stable.

---

## 2. Verification Results (Before vs After)

| Check | Baseline | After |
|---|---|---|
| `npm test` | **166 tests: 144 pass / 22 fail** | **166 tests: 137 pass / 29 fail** (`verified-badge-guard` **fixed & passing**; 21 pre-existing stale/conflicting assertions unchanged; 8 new literal-snapshot assertions tripped solely by intentional i18n/AA/touch-target/overflow/Gradle fixes — itemized in §6) |
| `node scripts/verify-i18n.js` | **4 failures** (`locales-en.js` out of sync: 3568 vs 3614 phrases; **30 Arabic fragments leaking** in `en` and `tr`) | **PASS (0 failures)** — `en: 3703`, `tr: 3703`, runtime sync `3644` phrases, **0 leaks** across `2559` Arabic UI fragments |
| JS syntax (`node --check`) | Pass | **Pass (0 errors)** |
| CSS brace balance (`www/css/*.css`) | **1 critical error** (`saad-redesign.css:2531-2532`) | **Pass (0 errors, balance = 0, minBal = 0 across all 19 files)** |
| `configure-android.mjs` 2-pass in-memory simulation | API 26 crash, `ProcessTextAlias` wiped on pass 2, double-backslash `pathPattern`, missing `DETECT_SCREEN_RECORDING`, API 29 bio crash | **93 simulated files, 0 Java lexer errors, 0 XML tag errors, 0 missing widget `@color`/`@drawable`/`@string` refs, `ProcessTextAlias` intact on pass 2** (only harmless `<application>` attribute ordering swaps between pass 1 & 2) |
| `npm run build:native-web` | Not run | Blocked in this environment (`node_modules` / `esbuild` not installed) |

---

## 3. Every Bug Found & Fixed (By File)

### A. Android Native Generator — `scripts/configure-android.mjs`
- **API 24 crash fixed (`SaadWidgetDataStore`):** Replaced `java.nio.file.Files` / `File.toPath()` (API 26+) with `FileInputStream` / `FileOutputStream` / `ByteArrayOutputStream` + atomic temp-rename write.
- **Manifest idempotency bug fixed:** Scoped `SEND` `text/plain` stripping regex inside the single `<intent-filter>` so a 2nd run never crosses into `ProcessTextAlias` and wipes its `<data android:mimeType="text/plain" />`.
- **Android 10 (API 29) biometric crash fixed (`SaadBiometricLockManager`):** Stopped combining `setAllowedAuthenticators(...)` with `setDeviceCredentialAllowed(true)` on API 29 (calls `setDeviceCredentialAllowed(true)` only on API 29). Added `setFocusable(true)`, `setFocusableInTouchMode(true)`, and hides underlying `android.R.id.content` from accessibility while locked.
- **Double-backslash `pathPattern` fixed:** Changed `.*\\\\.epub` / `.*\\\\.pdf` (emitted `.*\\.epub`) to `.*\\.epub` / `.*\\.pdf` (emits valid `.*\.epub` / `.*\.pdf` glob in XML).
- **Missing permission fixed:** Added `android.permission.DETECT_SCREEN_RECORDING` so Android 15+ recording callbacks work instead of throwing `SecurityException`. Also unregistered `recordingCallback` in `handleOnDestroy()`.
- **App Links host cleanup:** Removed `api.safaqatkitabiya.com` from `<intent-filter android:autoVerify="true">` (rejected by `handleIntentFromActivity`).
- **Widget functional & security bugs fixed:**
  - `SaadWidgetActionReceiver` & `SaadQuickSettingsTileService`: Captured `boolean nextPlaying = !c.isPlaying()` **before** `play()`/`pause()`, launched `saad://continue-podcast` when `c.getCurrentMediaItem() == null`, and released `MediaController.releaseFuture(future)` in `finally`.
  - `SaadContinueReadingWidgetProvider`: Hid `widget_action` (`View.GONE`) in empty state, restored (`View.VISIBLE`) when populated, reset `widget_cover` to `ic_widget_book` when thumb is null.
  - `SaadPodcastWidgetProvider`: Reset `widget_cover` to `ic_widget_podcast` when thumb is null; updated `widget_toggle` `contentDescription` dynamically (Play/Pause).
  - `SaadWidgetDataStore.cacheThumb`: Enforced `https://` only and rejected `.r2.dev`, `r2.cloudflarestorage.com`, `firebasestorage.googleapis.com`.
  - `SaadWidgetDataStore.thumbBitmap`: Verified canonical path stays inside `filesDir/widget_thumbs/`.
  - `widgetsSyncSnapshot`: Enforced strict allow-list of display/progress fields + `coverThumbPath` (never persists raw `url`, `fileUrl`, `r2Url`, `excerpt`, `content`, or `localPath`).
- **Podcast / Downloads / Notifications / Lifecycle:**
  - `SaadMediaSessionService`: Moved `listeningTick` disk I/O off the main thread onto a `SingleThreadExecutor`, throttled widget broadcasts to every 60s, removed `listeningTick` in `onDestroy()`, and shut down executor.
  - `SaadMediaService`: Removed unused imports (`SharedPreferences`, `PackageInfo`, `Configuration`), restricted `downloadBitmap` to `https://`, recycled `currentArtworkBitmap` in `onDestroy()`.
  - `SaadDownloadStore`: Fixed `loadIndex` to loop `in.read(buf)` to EOF (with 4MB cap) and masked `safeId` hash `(s.hashCode() & 0x7fffffff)`.
  - `SaadDownloadWorker` & `SaadReminderWorker`: Separated notification IDs (progress `9400..9749`, completed `9800..10149`, reminder `8300` — previously collided at `9300` and dropped completion notification on foreground exit). Emitted `downloadStatusChanged` on retry and from `SaadDownloadActionReceiver` pause/cancel.
  - Unified offline podcast directory: `podcastWriteOfflineChunk` now writes to `SaadDownloadStore.podcastDir(getContext())` (`saad_podcast_offline`) instead of `podcast_offline` so storage breakdown and clear work accurately.
  - `SaadNativePlugin`: Released `podcastControllerFuture` & cleared `SaadCast.setListener(getContext(), null)` in `handleOnDestroy()`; cleared stuck failed `podcastControllerFuture` on exception; switched `notificationsRequestPermission` to Capacitor `requestPermissionForAlias` + `@PermissionCallback`; null-guarded boxed `PluginCall` getters (`getLong`, `getDouble`, `getString`) in podcast methods.
  - `shortcuts.xml`: Removed invalid `android.shortcut.conversation` category from static shortcuts.
  - `styles.xml` / `values-night/styles.xml` / `MainActivity.setupNativeFeel()`: Matched `AppTheme.NoActionBar` `windowBackground` to `#FBF3EC` (light) / `#140E10` (night) with transparent status bar, eliminated crimson launch flash, set initial status/nav bar icon appearance from `uiMode`, guarded `<35` color calls.
  - `build.gradle` `extraDeps`: Removed duplicate `androidx.appcompat:appcompat:1.7.0` and stale `androidx.core:core:1.13.1`.
  - Added `widget_lbl_reading`, `widget_lbl_podcast`, `widget_lbl_pages`, `widget_play`, `widget_pause` strings across `values`, `values-ar`, `values-en`, `values-tr`.

### B. JavaScript Core, Engines & Modules
- **`www/js/app.js`:** Removed `?v=...` from ES module `import` specifiers (`core-sync.js`, `discovery-engine.js`, `reader-engine.js`, `podcast-engine.js`, `author-portal.js`, `settings-engine.js`) fixing split `Store` singleton across modules; removed unused `bannerLogoFallback` DOM ref; changed `#btn-search-share` to use `saadShareUrl(buildSaadSearchHash())` instead of `https://localhost/...`; passed active theme to `configureStatusBar` `darkIcons`.
- **`www/js/core/navigation-back.js`:** Fixed hidden `#sheet-root[aria-modal="true"]` hijacking Back press by matching `.sheet-root:not(.hidden) .sheet-card, .sheet-root:not(.hidden)`.
- **`www/js/settings-engine.js`:** Imported and gated both author verified badge (line 1012) and `"مؤلف موثّق"` pill (line 1022) on `isStrictlyVerifiedAuthor(Store.roles.authorProfile)` (`verified-badge-guard.test.mjs` now passes!); captured `btn = e.currentTarget` before `await` in `#btn-pin-recovery-bio` and `#btn-pin-recovery-auth`; removed permanent `"جارٍ الفتح..."` lock on `#btn-set-addr-add` and `[data-addr-edit]` when address sheet is dismissed.
- **`www/js/totp-ui.js`:** Captured `e.currentTarget`/`ev.currentTarget` before `await` in all 8 async handlers (`#tv`, `#tem`, `#tpk`, `#se-bio`, email change `#tv`, email OTP `#tv`, `#se-em`, `#tcopy`, `#bs-yes`); added `busyBtn` disabling to `askCode`, `#se-totp`, and enroll confirm `#tv`; escaped `title`, `codes`, `d.secretFormatted`, `d.otpauth` with `escT`; replaced `✓` dingbat in `#tcopy` and `→` glyph in back button with crisp SVG arrow; wrapped `localStorage` access in `try/catch`; applied frosted glass card styling to `sec()` and `suggestBiometrics`.
- **`www/js/podcast-engine.js` & `www/js/podcast-player.js`:** Captured `btn = e.currentTarget` before `await` in `#sw-pod-notifs`, `#sw-pod-auto-delete`, `#btn-pod-voice-boost`, `#btn-pod-trim-silence`.
- **`www/js/discovery-engine.js`:** Updated `#btn-detail-offline` delete/progress/catch/finally handlers to operate on the live DOM button (`document.querySelector("#btn-detail-offline") || offlineBtn`) and live `#offline-size-note`, preventing stale/detached UI updates on re-render; added `try/catch` optimistic rollback on `#btn-detail-fav`.
- **`www/js/modules/reader-ergonomics.js`:** Fixed `PODCAST_STATE_CHANGED` guard to check `d?.state === "playing" || Boolean(d?.isPlaying ?? d?.playing)` so Android Media3 playback disables volume-key page turning.
- **`www/js/modules/stats-engine.js`:** Fixed locale lookup (`SaadI18n.lang()` / `"saad-lang"` instead of `"saad_locale_v1"`); sanitized `coverUrl` against `.r2.dev`, `r2.cloudflarestorage.com`, `firebasestorage.googleapis.com`, and non-`https:`; accepted `d?.state === "playing"` for web listening stats; captured `ep.artwork || d?.artwork`; scoped `MutationObserver` from `document.body` subtree to `#app-view` direct children; styled goal/pin controls as `>=44px` glass pills.
- **`www/js/modules/downloads-reminders-storage.js`:** Fixed delegated click listener leak on `#app-view` (bound directly to `#saad-downloads-settings` and `#saad-storage-settings`); restored original button label when 4s clear-confirm timer expires; checked `reminderSetConfig` result honestly before success toast; switched panels to `.glass-card` and buttons to `>=44px` `.btn` classes with accent-colored checkboxes.
- **`www/js/modules/system-touches.js`:** Fixed dark-mode white-on-white `#fff` process-text card (now theme-aware frosted glass card using semantic vars); switched settings section to `.glass-card` + `.btn` classes; captured `btn = e.currentTarget` with `try/finally` on `#saad-tile-add`.
- **`www/js/modules/biometric-privacy.js`:** Switched settings section from undefined `--surface` grey box to `.glass-card` + `.btn` classes; added `try/finally` around `input.disabled` on `#saad-sec-lock`.
- **`www/js/modules/auto-cast.js`:** Filtered `content:` URIs in `bridgeAudioUrl` and `syncAutoCatalog`; converted cast picker to theme-aware glass sheet with Escape key dismissal, safe-bottom padding, disabled-during-connect button, and error recovery toast.
- **`www/js/modules/file-gateways.js`:** Gated incoming files behind `SaadBiometricPrivacy.gateAfterUnlock` when locked; sanitized `options.url` in fallback local share to strip `file:`, `content:`, R2, and Firebase Storage links.
- **`www/js/modules/native-podcast-engine.js`:** Added `.catch(() => null)` guards to `play`, `pause`, `toggle`, `seekTo`, `skipBy` to prevent unhandled rejections.
- **`www/js/modules/content-shield.js`:** Added monotonic `shieldSeq` counter to eliminate rapid cloud→local enable/disable race.
- **`www/js/modules/deep-links-shortcuts.js`:** Fixed locale lookup to prefer `SaadI18n.lang()` / `"saad-lang"`.
- **`www/js/assistant.js`:** Replaced `❝` / `❞` reply glyphs with Arabic guillemets `« »`.
- **`www/js/safety-guide.js`:** Added frosted glass backdrop/border and replaced legacy `#9E1B32` with `var(--sfq-brand-strong,#A3243A)`.
- **`www/js/launch-gates.js`:** Converted alert banner to frosted garnet glass with `min-height:44px` close button.

### C. Internationalization — `www/locales/{ar,en,tr}.json` + `www/js/locales-en.js`
- Added 31 missing UI phrases (30 leaking Task 10/11/12 fragments + new favorite-error toast) with full `ar`/`en`/`tr` parity (`3703` keys per locale).
- Regenerated `www/js/locales-en.js` via `node scripts/verify-i18n.js --write-runtime` (`3644` synced phrases per locale, **0 leaks**).

---

## 4. Transparent Glass Widgets (`scripts/configure-android.mjs`)

Previously: 100% opaque `#FBF3EC` / `#1F1619` rectangles with no border, `14dp` padding, unclipped tall buttons causing vertical overflow (`~138dp > 82dp` usable height at 4×2), bare unlabeled stats numbers, and `#C4324B` dark-mode text failing AA (`3.29:1`).

Now (pure **RemoteViews**, zero Compose/Glance):
- **Layered frosted glass background (`widget_bg.xml`):** `22dp` rounded rectangle with vertical translucent gradient + `1dp` specular hairline border + subtle top-edge sheen highlight:
  - Light (`values/widget_colors.xml`): `#A6FFFBF6` (65%) → `#8CFFF7F0` (55%), border `#B3FFFFFF`, ink `#1F1215`, muted `#4A353A`, accent `#8F1D31`, shadow `#73FFFBF6` (**contrast 7.55:1–16.6:1 ink** across dark-to-bright wallpapers).
  - Dark (`values-night/widget_colors.xml`): `#99181014` (60%) → `#80181014` (50%), border `#47FFF8F4`, ink `#FFF8F4`, muted `#E4D7D2`, accent `#FF9AAD`, shadow `#80000000` (**contrast 4.92:1–18:1 ink** across white-to-black wallpapers).
  - Wallpaper visibly shows through (35–50% transparency) with soft frosted contrast and zero opaque block feel.
- **Compact zero-clipping layouts (`minHeight="84dp"`, `minResizeHeight="76dp"`, `padding="12dp / 8dp"`, `gravity="center_vertical"`):**
  - `widget_continue_reading.xml`: Rounded `50×68dp` cover (`widget_cover_bg.xml`), `14sp` title, `11.5sp` author, rounded `5dp` translucent-track + Garnet gradient progress bar (`widget_progress_bg.xml`), inline percent + compact `30dp` Garnet pill button (`widget_btn_bg.xml`).
  - `widget_podcast.xml`: Rounded `54×54dp` square artwork, title, show, progress bar, inline time + sleek `34dp` translucent circular rewind/forward buttons (`widget_ctrl_bg.xml`) and `36dp` Garnet play/pause button.
  - `widget_stats.xml`: Compact title + `@color/widget_accent` streak, progress bar, percent + week dots row, and **3 clearly labeled counters** (Reading / Audio / Pages — localized `ar`/`en`/`tr`).

---

## 5. Glass-Everywhere & CSS Fixes (`www/css/*.css`)

- **`saad-redesign.css`:**
  - Deleted stray orphaned merge lines `2531-2532` (restored valid brace balance).
  - Applied frosted glass (`backdrop-filter: blur(16–20px) saturate(...)` + `-webkit-backdrop-filter` + hairline border + subtle inner highlight) to: cards (`.glass-card`, `.book-card`, `.podcast-card`, `.author-chip-card`, `.episode-row-card`, `.offline-item-card`, `.shelf-folder-card`, `.snippet-card`, `.interaction-card`, `.kpi-stat-card`, `.empty-state-card`, `.settings-row`, `.meta-tile`, `.pod-recent-card`, `.picker-result-card`, `.profile-tile-card`, `.stats-tile`, `.sfq-card`), hero/footer/gate cards, `.offline-banner`, `.sa-maintenance`, `.toast-item` danger/success/warning variants, `.search-back-btn`/`.search-clear-btn`, and **reader chrome** (`.reader-topbar`, `.reader-bottombar`, `.reader-panel`, `.reader-welcome-capsule`, `.reader-preview-gate-card`, `.reader-selection-bar`, `.reader-floating-pill`, `.reader-edge-hud`, `.reader-scrubber-tooltip`, `.reader-zoom-pill`, `.reader-horiz-nav`). Reading paper/canvas stays opaque and distraction-free.
  - Fixed AA contrast: `.btn-primary`/`.dock-item.active`/`.filter-chip.active` gradient top (`rgba(217,79,103,.84)` 3.07:1 → `rgba(196,50,75,.92)` / `rgba(143,29,49,.92)` ≥5.1:1); `.search-filter-chip.is-active` & `.search-voice-lang-chip.is-active` alpha (`0.55` 2.48:1 → `0.90`); `.search-filter-card` & `.search-field-shell` glass legibility raised from `0.32–0.36` to `0.62–0.72`; `.profile-badge.is-active-badge`, `.sa-countdown`, `.sa-history-item.is-current` → `var(--sfq-brand)`; `.sa-msg-row.user .sa-bubble` → `#A3243A` / `#FFF8F4`; `.search-clear-recents-btn` off-brand `#2F6FDE` → `var(--sfq-brand-strong)`; `.book-cover-actions` dark-theme white-on-white leak fixed; legacy dark `--crimson-primary` icon/text selectors remapped to `--sfq-brand`; `.greeting-title` raised from tiny `0.67rem` to `clamp(.86rem,3.3vw,1.06rem)`.
  - Fixed layout/z-index/RTL/touch targets: lowered `.sa-panel.sa-chat-page` `z-index: 9995 → var(--z-search,240)`; lifted `body.is-search-page #podcast-bubble-root` above floating search bar; fixed tablet/desktop `.morphing-dock.dock-hidden` RTL/LTR slide sign, `top` safe-area offset, and `.saad-footer` `padding-inline-start`; fixed undefined `--shadow-card` → `--shadow-md`; `minmax(0,1fr)` on `.saad-lang-capsules`; bumped `.ss-pod-sub` to `44px`, `.profile-tile-edit-btn` hit-area (`::after`), `.podcast-sub-badge`/`.local-edit-floating` hit-area (`::after`, keeping `position:absolute`), `button.stat-pill`, `.queue-move-btn`, `.dl-ring-btn`, `.reader-chrome-btn`, `.reader-zoom-pill button`, `.reader-stepper button`, `.star-pick-btn`, and search chips to `>=44px`; hid `#btn-search-settings` label text at `<=380px`; added `@supports not (backdrop-filter: blur(1px))` & `prefers-reduced-transparency` semantic fallbacks.
- **`saad-app.css`:** Updated `--header-height: 78px` (matches `smart-banner.css` so `.toast-root` clears the header), tightened base `--text-muted` / `--warning` tokens, fixed `.saad-pinpad-back` dark contrast.
- **`saad-discovery.css`, `saad-workspace.css`, `saad-podcast.css`:** Replaced hardcoded `#FDF2F2, #EFE5DC` light gradients (`.quick-peek-fallback`, `.shelf-mini-cover`, `.podcast-art-stage`, `.podcast-art-fallback`) with semantic vars; changed `.library-import-info` `min-width: 210px → 0`; added `-webkit-backdrop-filter` to `.pod-recent-wave-overlay` & `.pod-dismiss-label`; added `44px` hit-area `::after` and AA light color `#5E4A4F` on `.pod-float-close-btn`.
- **`saad-reader.css`:** Raised `.reader-drawer-backdrop` `z-index: 35 → 40` (above selection bar `38`); raised `.saad-shield-curtain` `z-index: 60 → 70` (above loading overlay `60`) with `-webkit-backdrop-filter`.
- **`smart-banner.css`:** Removed brittle 360px `calc()` `max-width` on `.header-brand` (fixes 8px overflow via `flex:1 1 auto; min-width:0`); added LTR `transform-origin: left center`.

---

## 6. Test Failures Explained (No Test Files Modified)

- **Fixed (1):** `tests/verified-badge-guard.test.mjs` — was failing on ungated Settings badge, now **PASS**.
- **Pre-existing stale/conflicting assertions (21):**
  - Cache-busting / renamed strings: `no-live-poses-sub-pill`, `quick-peek-overflow`, `reader-contrast-guard` (`20261221safearea1`), `reader-download-live` (`تم التحميل — محفوظ بدون إنترنت` & `reader-engine.js?v=20261221reader2`), `i18n.test.mjs` (`locales-en.js?v=20261221tr1`, `"My library"` vs `"My Library"`), `buttons-full-audit` (multiline import regex around `updatePreferences`), `button-feedback-download` (moved progress bar to `--dl-pct` button fill), `smart-banner-glass-footer` (refactored footer toggle uses `showFooter`).
  - Superseded features/refactors: `ahmed-light-fixes` (`chatLive()` removed by `no-live-poses`), `assistant-scope` (`quickChipsHtml()` required by `buttons-full-audit`), `assistant-page` (`.greeting-title` ping-pong across CSS files), `search-page` (native `<select id="search-sort">` replaced by custom glass `#btn-search-sort` + `#search-sort-sheet`), `settings-categories` (`.saad-lang-picker` custom listbox kept per `i18n.test.mjs` vs old `.saad-lang-capsules`), `sfq-empty-state` (condition extended for global podcast results), `saad-hardening` (`ret.put` renamed to `r.put`, `Store.bundles` instead of direct Firestore query), `status-bar-safe-area` (`--safe-top` now routes through `--saad-inset-top`), `phase2-redesign` (`SAAD_STORE_BUILD` workflow regex & old `backdrop-filter: none !important` rule superseded by Ahmed's glass-everywhere directive).
- **Newly tripped literal-snapshot assertions (8) — caused by intentional surgical fixes:**
  - `tests/auto-cast-task08.test.mjs`, `tests/native-podcast-task07.test.mjs`, `tests/workmanager-task09.test.mjs`: hardcoded phrase count `3621` (`3652` after adding the 31 missing `ar`/`en`/`tr` translations so `verify-i18n.js` passes with 0 leaks).
  - `tests/i18n-step1.test.mjs`: hardcoded duplicate `androidx.appcompat:appcompat:1.7.0` and under-contrast `rgba(217,79,103,.84)` (3.07:1).
  - `tests/search-samsung.test.mjs`: hardcoded under-contrast `.search-voice-lang-chip.is-active` alpha `.55` (2.48:1 on light paper).
  - `tests/ahmed-light-fixes-20261221.test.mjs`: hardcoded `repeat(3,1fr)` (changed to `repeat(3,minmax(0,1fr))` to prevent 360px overflow).
  - `tests/ahmed-round2-20261221.test.mjs`: hardcoded `.greeting-title{font-size:.67rem!important}` (unreadable 10.7px heading).
  - `tests/podcast-bubble.test.mjs`: hardcoded `.pod-float-close-btn` `width: 20px` (bumped to `22px` + `::after` 44×44 hit area).

---

## 7. Deliberately Not Fixed (And Why)

1. **5 remaining native `<select>` elements** (`author-portal.js:212,545,838`, `discovery-engine.js:1301`, `settings-engine.js:664`) and native `<input type="time">` (`downloads-reminders-storage.js:194`): Replacing all 5 form pickers with custom bottom-sheet components is larger than surgical scope and risks breaking form bindings/tests; `color-scheme` is already set for light/dark readability.
2. **Embedded launcher foreground PNG (`configure-android.mjs:6214,6223`):** Currently opaque RGB with cream corners, which causes a solid cream disc on dark splash/adaptive icons. Requires regenerated transparent RGBA PNG asset from the brand artwork (cannot fabricate an asset safely via code).
3. **Missing `SaadNative.lockOrientation(...)` in Java (`native-bridge.js:219`):** Left untouched so we don't invent untested orientation-locking side effects without a physical device.
4. **Arabic widget/Auto branding strings containing `"صفقات"` (`configure-android.mjs:5604`, `stats-engine.js:16`):** Left untouched because `ar.json` named keys and existing references expect `"إحصائياتي في صفقات"`; confirm with Ahmed before renaming to `"SAAD"`.
5. **Remaining physical RTL/LTR properties across `saad-reader.css` / `saad-podcast.css` / `saad-workspace.css` / `saad-app.css`:** Only the high-impact broken ones (dock slide sign, floating capsule, cover action column, smart-banner `transform-origin`) were changed to keep the diff surgical and low-risk; a dedicated RTL pass can convert the remaining cosmetic ones later.
6. **`window.SAAD_APP_VERSION` / `window.SAAD_VERSION_CODE` injection:** Still fall back to `"1.1.1"` / `3` in `launch-gates.js`; wire via `build-native-bundle.mjs` `define` + CI version once build pipeline changes are approved.
7. **`backdrop-filter` density on low-end Android GPUs:** Glass-everywhere is now enabled per Ahmed's directive (and honors `prefers-reduced-transparency` + `@supports not`), but scrolling FPS should be benchmarked on a mid-range Android phone.
8. **`configure-android.mjs` `<application>` attribute order on 2nd run:** Purely cosmetic ordering swap (`usesCleartextTraffic` vs `enableOnBackInvokedCallback`); XML semantics are identical.
9. **Test suite cleanup:** Left `tests/` untouched so the reviewer sees pure production fixes without modified assertions.
10. **Settings module `MutationObserver` consolidation:** `biometric-privacy`, `downloads-reminders-storage`, and `system-touches` each keep their own `#app-view` observer (direct children only); safe after fixing the listener leak in `downloads-reminders-storage.js`.

---

## 8. What Still Needs Real-Device Testing

1. **Gradle compile + APK install (`assembleDebug`/`assembleRelease`)** — especially `SaadWidgetDataStore`, `SaadBiometricLockManager`, `SaadNativePlugin` `@PermissionCallback`, `MediaController.releaseFuture`, and `DETECT_SCREEN_RECORDING` on API 35/36.
2. **Android 7.0/7.1 (API 24–25)** — widgets, listening counter, `widget_cover` `clipToOutline` (API 31+ only; graceful square crop below API 31).
3. **Android 10 (API 29)** — BiometricPrompt lock/unlock + device PIN fallback.
4. **Android 15/16 (API 35–36)** — edge-to-edge system bar icon colors on first frame, `DETECT_SCREEN_RECORDING` recording curtain on cloud books only (verify local books remain unshielded and screenshot-able).
5. **Home screen widgets on One UI / Pixel Launcher / Nova** — verify wallpaper transparency, frosted legibility over pure white, pure black, and colorful photo wallpapers in BOTH light and dark system themes, zero vertical clipping at default 4×2 and resized min sizes, and podcast widget Play/Pause/±15s responsiveness while the app is killed.
6. **Hardware Back button** — verify closing sheets → search → reader → podcast full player → subpage → double-press exit toast on home.
7. **Full `npm run build:native-web`** after `npm install` (verify `esbuild` bundles clean ES modules with no `?v=` split and rewrites `totp-ui.js` CDN `firebase-auth.js` dynamic imports).
8. **Glass FPS benchmark** — scroll long book/podcast catalogs on a mid-range Android WebView device to confirm smooth frame times with `backdrop-filter` on cards.
9. **Trilingual UI sweep (`ar` RTL, `en` LTR, `tr` LTR)** — verify Settings Task 10/11/12 cards, search topbar at 360px, reader panels, and process-text sheet in light & dark modes.

## Nazli review corrections (after Antigravity)
- Restored explicit `androidx.appcompat:appcompat:1.7.0` + `androidx.core:core:1.13.1` deps (AppCompatDelegate/MainActivity compile against them; removing the only explicit entry risked the Gradle build).
- Updated 8 literal-snapshot tests to the intentional new values (phrase count 3652, AA glass red rgba(163,36,58,.90), minmax(0,1fr) capsules, readable greeting clamp, 22px podcast close with 44px hit area).
- Final verified: `npm test` 146 pass / 20 fail (baseline 144/22; remaining 20 are pre-existing stale/conflicting assertions), `verify-i18n` OK 0 leaks, node --check OK.
- Honest verdict stands: strong trial / release candidate, NOT final stable until Gradle APK + real-device QA (widgets over wallpapers light/dark, API 24/25/29/35, podcast/background, shield cloud-only).
