# SAAD — Configurable & Responsive Widgets Report

**Target:** `A1HMEDRASHAD/safaqat-app`, branch `feat/new-version` (trial working tree; **no commit, push, branch, merge, or APK**).  
**Scope:** Surgical widget upgrade preserving all prior uncommitted audit and notification/biometric edits. Pure **RemoteViews + AppCompat XML** (no Compose, no Glance, no Material3). Translucent frosted-glass identity and Garnet accent from the audit stay intact.

---

## 1. Files Changed

- **[scripts/configure-android.mjs](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/scripts/configure-android.mjs)**
  - Added `SaadWidgetPrefs.java`: per-`appWidgetId` `SharedPreferences("saad_widget_prefs")` with allow-listed getters/setters and `delete`/`deleteAll` cleanup on widget removal.
  - Added `SaadWidgetConfigActivity.java` + `layout/activity_widget_config.xml` + `values{,-night}/styles_widget.xml` (`Theme.Saad.WidgetConfig`): single lightweight translucent configuration sheet (ضبط) serving all 3 widgets with live glass preview, `>= 48dp` segmented pill targets, RTL-safe start/end layout, trilingual strings (`values`, `values-ar`, `values-en`, `values-tr`), `RESULT_CANCELED` default, `INVALID_APPWIDGET_ID` guard, instant single-widget refresh (`SaadWidgetDataStore.updateWidget`), and `RESULT_OK` with `EXTRA_APPWIDGET_ID`.
  - Registered `SaadWidgetConfigActivity` in `AndroidManifest.xml` inside its own idempotent `if (!xml.includes("SaadWidgetConfigActivity"))` block (`exported="true"`, `excludeFromRecents="true"`, `taskAffinity=""`, `APPWIDGET_CONFIGURE`, standard launch mode so `setResult` never drops, no `screenOrientation` pin on translucent activity).
  - Updated all 3 `appwidget-provider` XMLs with `android:configure`, `android:widgetFeatures="reconfigurable"`, `minResizeWidth="180dp"`, `minResizeHeight="44dp"`, `maxResizeWidth="560dp"`, `maxResizeHeight="440dp"`, keeping `targetCellWidth="4"`, `targetCellHeight="2"`, `updatePeriodMillis="0"`.
  - Updated `SaadWidgetBase.java`: `SIZE_SLIM` / `SIZE_MEDIUM` / `SIZE_LARGE` bucket selection (`selectSizeBucket`), `buildResponsive` using API 31+ `new RemoteViews(Map<SizeF, RemoteViews>)` with pre-31 `Bundle` fallback, `onAppWidgetOptionsChanged`, `onDeleted` calling `SaadWidgetPrefs.deleteAll`, `applyGlass`, `setOptionalCover`, and collision-free per-`(appWidgetId, slot)` `PendingIntent` request codes (`widgetRequestCode`).
  - Updated `SaadWidgetDataStore.java`: added `thumbBitmap(ctx, path, maxW, maxH)` using `inSampleSize` + `Bitmap.Config.RGB_565` (keeps API 31+ multi-size RemoteViews payloads far below Binder `TransactionTooLargeException`), added `updateWidget(ctx, appWidgetId)`, and kept `stats.last7Days` today entry in sync inside `addListeningSeconds`.
  - Updated `SaadContinueReadingWidgetProvider.java`, `SaadPodcastWidgetProvider.java`, `SaadStatsWidgetProvider.java` with slim / medium / large layouts and per-id pref support.
  - Added 6 new responsive layouts (`*_slim.xml`, `*_large.xml`), updated 3 medium layouts (moving cover gap to `marginEnd` so hiding cover collapses space cleanly in RTL and LTR; wrapping podcast buttons in `widget_controls`), added drawables (`widget_bg_clear.xml`, `widget_bg_solid.xml`, `widget_vbar_bg.xml`, `widget_tile_bg.xml`, `widget_pill_accent_bg.xml`, `widget_cfg_sheet_bg.xml`, `widget_cfg_option_bg.xml`, `widget_cfg_option_active_bg.xml`), extended `values{,-night}/widget_colors.xml`, and added 22 trilingual `saad_widget_*` strings.
  - Updated `SaadNativePlugin.widgetsSyncSnapshot` to allow-list `continueReadingList` (max 4 entries, rejects empty or `..` IDs and empty titles, caches cover thumbs via `cacheThumb`, never stores raw URLs/excerpts/file links).
- **[www/js/modules/stats-engine.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/modules/stats-engine.js)**
  - Exported `buildContinueReadingList(readingProgress, books, lastBook, maxItems = 4)` and included `continueReadingList` in `syncWidgets` (with fallback from `continueReadingList[0]` when `lastBook` is unset).
  - Strictly allow-lists `{ bookId, origin, title, author, progressPercent, currentPage, totalPages, coverUrl }` — excludes finished books, invalid IDs, `http://`, `.r2.dev`, `r2.cloudflarestorage.com`, `firebasestorage.googleapis.com`, and never emits excerpts or file/audio/R2 links.
  - Zero new Arabic UI strings added, preserving `www/locales/{ar,en,tr}.json` at 3705 phrases.
- **[tests/widget-config-responsive.test.mjs](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/tests/widget-config-responsive.test.mjs)** *(new, 4 tests)*
  - Covers manifest/provider XML config & reconfigurable attrs, Java lexer/import/duplicate-method/API-24 static checks, XML well-formedness & resource/ID cross-references, per-id prefs defaults & cleanup, responsive size logic, trilingual parity & zero Arabic leaks in non-ar strings, and `continueReadingList` sanitization (excerpt/R2 blocking, finished exclusion, cap at 4, empty state).

---

## 2. Configuration Options (ضبط)

All defaults match the audited widgets so existing installed widgets keep their exact current look. Options are stored per `appWidgetId` and deleted automatically in `onDeleted`.

| Option | Applies To | Values | Default | Effect |
|---|---|---|---|---|
| **Glass style** (`glass`) | All 3 widgets | `clear` / `frosted` / `solid` | `frosted` | `clear`: ultra-translucent wallpaper glass (35% -> 25% alpha + shadow); `frosted`: exact audited translucent palette (65% -> 55% light, 60% -> 50% dark); `solid`: crisp high-contrast warm glass (92% -> 87% light, 90% -> 85% dark). |
| **Cover image** (`showCover`) | Reading, Podcast | `true` / `false` | `true` | Shows or hides the rounded cover/artwork thumbnail; margin sits on the cover (`marginEnd`) so hiding collapses space symmetrically in RTL and LTR. Hidden in config UI for Stats. |
| **Reading layout (large)** (`readingMode`) | Reading | `list` / `single` | `list` | In large (4x3/4x4), `list` shows up to 4 recent in-progress books (each row opens `saad://continue-reading?id=...&origin=...`), while `single` shows an expanded hero card for the current book. Slim/medium always show the single current book (unchanged 4x2 default). |
| **Focus** (`statsFocus`) | Stats | `today` / `streak` | `today` | `today`: emphasizes today's minutes/goal progress (exact current look); `streak`: emphasizes current streak, best streak, and active days out of 7. |
| **Playback controls** (`showControls`) | Podcast | `true` / `false` | `true` | Shows or hides `-15s / play-pause / +15s` buttons; when hidden on slim, displays elapsed time cleanly. |
| **Artwork background** (`artworkBg`) | Podcast | `true` / `false` | `true` | Fills the rounded card background with the episode cover behind a dark Garnet-tinted scrim (`widget_podcast_scrim.xml`) for crisp white text & frosted-white controls; falls back cleanly to the configured glass style when turned off or when no artwork bitmap is cached locally. |

---

## 3. Responsive Size Matrix

Breakpoints use `OPTION_APPWIDGET_MIN_HEIGHT` (pre-API 31) and `SizeF` map entries `(180, 44)` / `(180, 88)` / `(180, 172)` on API 31+. Provider bounds: `minResizeWidth=180dp`, `minResizeHeight=44dp`, `maxResizeWidth=560dp`, `maxResizeHeight=440dp`, default `targetCellWidth=4`, `targetCellHeight=2`.

| Widget | Slim (4x1, `< 84dp`) | Medium (4x2, `84–167dp`, default) | Large (4x3 / 4x4, `>= 168dp`) |
|---|---|---|---|
| **Continue Reading** | Single row: `28x38dp` cover (opt), title, `4dp` bar, `%`, `28dp` Continue pill | Audited 4x2 card: `50x68dp` cover (opt), title, author, `5dp` bar, `% · page`, `30dp` Continue pill | **List mode:** header + count badge + up to 4 rows (`28x38dp` cover opt, title, author, bar, `%`), each row opens its book; honest empty card -> `saad://library`. **Single mode:** `70x94dp` cover hero, title, author, bar, `% · page / total`, pill button. |
| **Podcast** | Single row: `36x36dp` cover (opt), title, `4dp` bar, compact `28/34/28dp` controls (or time if controls off) | Audited 4x2 card: `54x54dp` cover (opt), title, show, `5dp` bar, `pos / dur`, `34/36/34dp` controls (opt) | Header row (`68x68dp` cover opt, status badge, 2-line title, show), `6dp` bar, split `pos` / `dur` times, centered `40/46/40dp` controls (opt). |
| **Stats** | Single row: accent pill (today ratio or streak), headline + `4.5dp` bar, compact week dots | Audited 4x2 card: title/streak (or streak/best in streak mode), `6dp` bar, ratio + dots, 3 labeled counters (Reading/Audio/Pages) | Header + streak pill, hero metric (`today` min/goal or `streak` + best), `6dp` bar, 3 glass metric tiles, 7 vertical clip `ProgressBar` mini-bars + status dots + locale weekday labels (hidden if no `last7Days` data). |

---

## 4. Verification Results

| Check | Baseline | After |
|---|---|---|
| `npm test` | **174 tests: 154 pass / 20 fail** | **178 tests: 158 pass / 20 fail** (+4 new widget tests passing, 0 regressions; same 20 pre-existing failures untouched) |
| Widget tests (`stats-widget`, `stats-widgets-task10`, `widget-config-responsive`) | 4 pass | **8 / 8 pass** |
| `node scripts/verify-i18n.js` | OK (0 failures) | **OK — 0 missing keys, 0 Arabic leaks** (`en`/`tr`: 3756 keys, 3697 synced phrases, 2608 swept fragments) |
| `node --check` (`configure-android.mjs`, `stats-engine.js`) | Pass | **Pass (0 errors)** |
| Static Java checks (8 generated classes + `widgetsSyncSnapshot` slice) | — | **Pass**: balanced delimiters, 0 duplicate imports, 0 duplicate method signatures, 0 raw newlines in strings, 0 `java.nio.file` API 26+ calls, 0 Glance/Compose/Material3 deps |
| XML & resource cross-ref checks | — | **Pass**: 10 layouts, 13 drawables, 3 provider XMLs, light/night `widget_colors.xml` + `styles_widget.xml` well-formed; all `R.id`/`R.layout`/`R.drawable`/`R.color`/`@string/saad_widget_*` resolve; `values`/`values-ar`/`values-en`/`values-tr` parity with 0 Arabic leaks outside `values-ar` |

---

## 5. Real-Device Test Checklist (Ahmed's Phone)

1. **Add & configure all 3 widgets:** Place each widget from the launcher; verify `SaadWidgetConfigActivity` opens over dimmed wallpaper in warm light and dark themes, RTL Arabic + LTR English/Turkish. Test Cancel / Back (widget not placed or prior settings unchanged) and Save (immediate home-screen update).
2. **Reconfigure existing widgets:** Long-press -> edit/pencil button (API 28+ `reconfigurable`). Verify previously saved choices pre-select cleanly, and multiple instances of the same widget hold independent prefs. Verify deleting one instance does not affect another.
3. **Glass readability:** Test `clear`, `frosted`, and `solid` over bright, dark, and busy photo wallpapers in both Light and Dark system modes.
4. **Cover toggle & Podcast controls toggle:** Hide cover on Reading (slim/medium/large list & hero) and Podcast (confirm zero gap left in RTL/LTR). Hide Podcast controls (verify time appears on slim and taps still open episode).
5. **Resize sweep (4x1 -> 4x2 -> 4x3 -> 4x4):** Verify zero clipping or text overlap on Pixel/OneUI launchers, confirm slim feels genuinely single-row, confirm large Reading list shows up to 4 in-progress books and each row tap opens the **correct** book (including after biometric unlock if locked), and confirm large Stats 7-day mini-bars render vertically and update after native background podcast listening.
6. **Cloud shield & empty states:** Verify a freshly signed-out / empty account shows honest empty cards tapping to `saad://library` / `saad://podcast`. Confirm thumbnails load for public HTTPS covers only and no Binder `TransactionTooLargeException` occurs with 4 cover thumbnails in large mode.

---

## 6. Honest Limits

- **No `javac`, Gradle, `android/`, or `node_modules` in this environment:** Generated Java, XML, and resource files were verified by executing `writeSaadWidgets()` into a temp directory and running static checks — full `npm run android:sync` + Gradle compile + real-device QA remain required before shipping.
- **No dynamic `progressDrawable` swap on vertical bars:** `RemoteViews` cannot call `setProgressDrawable`, so goal-met vs partial distinction on large Stats mini-bars relies on vertical gradient intensity plus the colored status dot (`●`/`◐`/`○`) beneath each bar.
- **Config preview is a stylized mini-card:** `activity_widget_config.xml` previews glass intensity, cover visibility, and mode label live using the real widget drawables rather than inflating live snapshot book covers inside the dialog.
- **Pre-existing 20 failing tests:** Unchanged from baseline (`154/20` -> `158/20`), not touched.

---

## 7. Podcast Player Artwork Upgrade & Stats Verification (Trial Pass)

### Podcast Player Widget Upgrade
- **Full-bleed artwork + Garnet scrim (`scripts/configure-android.mjs`):**
  - Converted all 3 responsive layouts (`widget_podcast_slim.xml`, `widget_podcast.xml`, `widget_podcast_large.xml`) to a `FrameLayout` card hosting full-bleed `widget_art_bg` + dark Garnet-tinted `widget_art_scrim` (`drawable/widget_podcast_scrim.xml`, `#992A0C16 → #BA1F0B12 → #DB16080D`, `22dp` rounded corners, subtle specular hairline border & top sheen).
  - Added `SaadWidgetDataStore.roundedBgBitmap(ctx, path, targetW, targetH, radiusPx)` using center-crop `Matrix` + `BitmapShader` + `drawRoundRect` (API 24+ rounded corners matching card silhouette), recycling intermediate bitmaps cleanly. Dimensions stay compact (`160×46` slim, `160×88` medium, `160×112` large; capped `<=200×140`, ~155KB total across all 3 API 31+ `SizeF` variants) to stay far below Binder `TransactionTooLargeException`.
  - Bumped `SaadWidgetDataStore.cacheThumb` cap to `240×240` (`<45KB` cached, `<60KB` hard guard, public HTTPS only — `.r2.dev` / `r2.cloudflarestorage.com` / `firebasestorage.googleapis.com` remain blocked).
  - Added dark-artwork contrast drawables (`widget_ctrl_art_bg.xml`, `widget_track_art_bg.xml`, `widget_pill_art_bg.xml`) and white/blush ink (`#FFF8F4` / `#EFE0DA`) with `setColorFilter` on `-15`/`+15` buttons so Light Mode stays legible over dark artwork.
  - Added explicit `setOnClickPendingIntent` on `widget_root`, `widget_cover`, and `widget_title` opening `saad://continue-podcast?id=...`, plus LTR `-15` / `+15` labels (`widget_rewind_label` / `widget_forward_label`) bound directly to `ACTION_REWIND` / `ACTION_FORWARD` on medium and large.
  - Cleared background with `setBackgroundResource(0)` when artwork mode is active or resetting `widget_progress_shell` in glass mode (no `android.R.color.transparent` overhead).
- **Config toggle (`SaadWidgetPrefs` + `SaadWidgetConfigActivity`):**
  - Added `w_<id>_podcast_art_bg` (default `true`, deleted in both `delete` and `deleteAll`), exposed `cfg_art_bg_section` exclusively for the podcast widget in `activity_widget_config.xml` with live Garnet-scrimmed vs glass preview, and added trilingual `saad_widget_cfg_artwork_bg` (`values`/`values-ar`/`values-en`/`values-tr`: `خلفية الغلاف` / `Artwork background` / `Kapak arka planı`).
- **Immediate seek & cold-start artwork preservation:**
  - `SaadWidgetActionReceiver` now writes the sought `positionMs` (and `durationMs` on forward) directly to `SaadWidgetDataStore` snapshot immediately after `c.seekTo(target)` before `updateAll(ctx)`, so the progress bar and time jump instantly without opening the app.
  - `www/js/modules/stats-engine.js` now restores `artwork`, `podcastTitle`, `currentTime`, and `duration` from `Store.podcastProgress` on cold start (`!lastPodcast`), and preserves prior `positionMs`/`durationMs`/`coverUrl` when pause events omit them.

### Stats Widget Verification
- Verified `widget_stats_slim.xml` is truly slim (`4×1`, `5dp` vertical padding, single row: accent pill + title & `4.5dp` bar + week dots).
- Verified `statsFocus` (`today` / `streak`) works across slim, medium, large, and `SaadWidgetConfigActivity`. No code changes required.

### Updated Verification
- `tests/widget-config-responsive.test.mjs`: **5 / 5 pass** (added artwork/scrim/config/fallback/`-15/+15`/seek/Binder-cap test).
- `npm test` (full suite after widget + header + prefs passes): **188 tests: 168 pass / 20 fail** (baseline `158 pass / 20 fail`, **+10 new passing, 0 regressions**).
- `node scripts/verify-i18n.js`: **OK** (`3777` keys, `3697` phrases, `2605` fragments, `0` leaks).
- `node --check`: **Pass** (`scripts/configure-android.mjs`, `www/js/modules/stats-engine.js`).

### Extra Device Checklist Items (Podcast Artwork)
1. **Bright & busy album art:** Verify dark Garnet scrim guarantees white title, show name, times, and `-15`/`+15` legibility on pure-white and high-contrast episode covers in both Light and Dark system modes.
2. **Artwork background OFF & missing artwork fallback:** Toggle `Artwork background` -> `Hide` in widget settings and also test an episode with no artwork; confirm clean fallback to `clear`/`frosted`/`solid` glass with themed ink and no stuck dark scrim.
3. **Closed-app controls:** Pause/play and tap `-15`/`+15` (both icon and label) while app UI is backgrounded/closed; verify progress bar & time update immediately and tapping artwork or title opens the episode.
4. **API 24–30 rounded corners & Binder safety:** Confirm `roundedBgBitmap` clips corners symmetrically to `22dp` on Android 7–11 and resize 4×1 ↔ 4×2 ↔ 4×4 with zero `TransactionTooLargeException` crashes.
5. **No Gradle/APK build in this environment:** Still requires full `npm run android:sync` + Gradle compile + real-device QA before release.
