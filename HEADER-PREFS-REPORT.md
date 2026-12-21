# SAAD — Smart Header & Optional On-Device Preferences Report

**Target:** `A1HMEDRASHAD/safaqat-app`, branch `feat/new-version` (trial working tree; **no commit, push, branch, merge, or APK**).  
**Identity:** Warm paper / Garnet (`#C4324B`), transparent frosted glass, official Kontrol logo ONLY (source unchanged). All prior uncommitted audit, notification/biometric, and widget changes preserved.

---

## 1. Smart Top Banner / Header

### Files Changed
- **[www/js/smart-banner.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/smart-banner.js)**
- **[www/css/smart-banner.css](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/css/smart-banner.css)**
- **[tests/header-smart-state.test.mjs](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/tests/header-smart-state.test.mjs)** *(new, 3 tests)*

### Audit Findings Fixed
1. **Per-page shrinking bug:** Previously `discover`, `library`, `podcast`, `settings`, `book`, and `author` all matched `compact-route`, permanently shrinking the Kontrol logo to `scale(.9)` (`52px` mobile, `48.6px` at `360px`).
2. **Scroll layout jump:** `[data-banner-mode="compact"]` previously reduced `.header-inner` `min-block-size` from `78px` → `64px` mid-scroll, jumping page content underneath.
3. **Stuck tucked header on navigation:** `pushState` / `popstate` did not reset `tucked`, so tapping a link while scrolled down could land on a new page with the header stuck hidden.
4. **Missing keyboard / input focus guard:** Only CSS `:focus-within` on the header existed; typing in page inputs or opening the soft keyboard did not guarantee visibility.
5. **Narrow `360px` logo shrink & LTR alignment:** `smart-banner.css` dropped `.header-brand` to `54px` at `<=380px`, and `saad-redesign.css` forced `object-position: right center` even in LTR mode.

### New Behavior & State Machine (`window.SaadSmartBanner`)
Pure, unit-testable functions: `parseRoute`, `classifyPagePolicy`, `computeBannerMode`, `stepScrollState`.

| Route / Context | Policy | Scroll & Focus Behavior |
|---|---|---|
| `home`, `discover`, `library`, `podcast` (catalog), `book`, `author` | `smart` | Full logo at top (`y <= 16`), subtle glass compact at `y >= 48` (constant flow height, `transform` only), tucks smoothly on scroll down (`d > 8 && y > 140`), reappears on scroll up (`d < -8`) or top. |
| `episode/:id`, `podcast/:id`, `body.is-podcast-full` / `is-episode-page` | `minimal` | Clean slim visual (`scale(.88)`), auto-hides quickly on scroll down (`d > 6 && y > 80`), reappears on scroll up (`d < -8`) or top. |
| `#reader-root` open | `hidden` | Header hidden so reader's own minimal auto-hiding topbar owns the screen. |
| `settings`, `security`, `my-works`, `subscriptions`, `package(s)`, `about`, `privacy`, `terms` | `stable` | Always visible, never tucks on scroll down. |
| `search` / `is-search-page`, `assistant` / `sa-assistant-route` | `hidden` | `.saad-header` hidden to avoid double-stacking above `#search-page`'s dedicated `.search-topbar` (which remains stable visible) and `#sa-assistant-page`. |
| `login`, `auth`, `checkout`, `account?id=cart` | `focus` | Visible, hides theme/search action clutter. |
| Header focus / text input focus / `visualViewport` keyboard open | guard | Overrides `tucked` to keep header visible; `inert` applied only while tucked and unfocused. |

### Logo, Glass, Motion & 360px Craft
- **Official Kontrol logo source unchanged:** `https://api.safaqatkitabiya.com/public/brand/1797766143408_ad3f2a06_251.png`, transparent background, logo-only inside `#banner-logo-link`.
- **Bigger & balanced:** Desktop `68px` logo inside `78px` constant-height floating glass pill; mobile `<=480px` and `360px` (`<=380px`) keep full **`58px`** logo height (up from `54px` at `<=380px` and no longer shrunk by `compact-route`), balanced beside three `44×44px` circular glass action buttons (~`182×58px` available for logo on `360px`).
- **RTL/LTR safe:** `object-position: right center` (RTL) / `left center` (LTR) and matching `transform-origin`.
- **No layout jump / hidden content:** Constant `min-block-size` across scroll states, `transform`/`opacity` only, `html { scroll-padding-top: calc(var(--header-height, 78px) + var(--safe-top, 0px) + 18px) }`.
- **Accessibility:** Honors `prefers-reduced-motion: reduce` (disables transitions & compact scale) and `prefers-reduced-transparency: reduce` (solid `--bg-elevated`).

---

## 2. Optional On-Device Preferences Algorithm (Gemini-designed)

### Files Changed / Added
- **[www/js/modules/preferences-engine.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/modules/preferences-engine.js)** *(new, pure engine + Store integration + Settings UI)*
- **[www/js/core/feature-flags.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/core/feature-flags.js)** *(added `FEATURE_OPTIONAL_PREFS: true`)*
- **[www/js/app.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/app.js)** *(initialized `PreferencesEngine.init(Store, isKidsModeActive)`)*
- **[www/js/discovery-engine.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/discovery-engine.js)** *(switched Discover rows & smart sort to `PreferencesEngine`, added explainable row titles & card pills)*
- **[www/js/podcast-engine.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/podcast-engine.js)** *(added personalized suggested shows section in Explore tab with explainable badges when active)*
- **[www/js/assistant.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/assistant.js)** *(delegated `buildQuoteQueue()` to `window.SaadPrefsEngine.rankQuotes` + rebuilds on `saad:prefs-changed`)*
- **[www/js/settings-engine.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/settings-engine.js)** *(added `recommendations` category for owner/member roles, mounted `#set-prefs-slot`; kids profile stays blocked)*
- **[www/locales/ar.json](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/locales/ar.json)**, **[en.json](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/locales/en.json)**, **[tr.json](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/locales/tr.json)** *(21 trilingual `named` keys `prefs.*`; `phrases` untouched at `3705`)* + regenerated **[www/js/locales-en.js](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/www/js/locales-en.js)**
- **[tests/preferences-algo.test.mjs](file:///home/hatch/workspace/safaqat-antigravity/audit-trial/repo/tests/preferences-algo.test.mjs)** *(new, 6 tests)*

### Algorithm Design
- **On-device only:** Zero network requests (`fetch`/`XMLHttpRequest`/`sendBeacon` absent). State stored per profile in `localStorage` (`saad_prefs_algo_v1_<profileId>`).
- **Optional, transparent, no dark patterns:**
  - Default `enabled: true` for non-kids profiles; users can turn it off anytime in **Settings → Personalized suggestions**.
  - When OFF (or feature flag off), Discover, Quotes, and Podcasts fall back cleanly to neutral quality/popularity order with zero personal boost and zero `because_read`/`because_listened` labels (`prefs.off_badge` shown honestly on the picks row).
  - **Kids profile hard-off:** Whenever `isKidsModeActive()` is true, personalization is forced `false` regardless of saved preference; quotes still filter to kids-friendly content only.
- **Local signals & weights:**
  - Books: finished (`>=95%` / `finished === true`) weight `6.0` (while penalizing re-surfacing that finished book by `-12`), active progress (`>=50%` `4.8`, `>=15%` `3.5`, `>0%` `1.8`), favorites `5.0`, readLater `2.5`, followedAuthors `6.0`, categories/authors/tags.
  - Listening: completed podcast episodes `4.8`, active (`>=45s`) `3.0`, subscriptions `4.0 × 0.75`, show/episode terms & categories.
  - Quotes & recent searches: local liked quotes (`+5`), recent searches (`0.9 × decay`).
- **Recency decay:** Exponential 21-day half-life (`0.5^(ageDays/21)`), floored at `0.15` (`0.55` when timestamp missing) so recent habits steer recommendations while older tastes fade smoothly.
- **Anti-bubble diversity & exploration:**
  - Greedy re-ranking penalizes repeated categories (`-4.5 * count`) and repeated authors (`-7.5 * count`) for books, repeated show authors (`-5 * count`) for podcasts, and consecutive same author/category (`-6` / `-4`) for quotes.
  - Exploration slots promote high-quality books from unseen categories/authors (every 5th slot in Discover rail, every 4th slot in Podcast suggestions) labeled `Fresh pick` / `اكتشاف جديد`.
- **Explainable labels:** Every personalized book/podcast item carries `reason`:
  - `read` → `«لأنك قرأت»` / `«لأنك قرأت «{title}»»` (`Because you read` / `Okuduğun için`)
  - `listened` → `«لأنك استمعت»` / `«لأنك استمعت إلى «{title}»»` (`Because you listened` / `Dinlediğin için`)
  - `explore` → `«اكتشاف جديد»` (`Fresh pick` / `Yeni keşif`)
- **Non-destructive reset:** `resetForActiveProfile()` records `resetAtMs` and snapshots pre-reset `favorites`/`readLater`/`followedAuthors`/`podcastSubscriptions` IDs into `excluded`, and clears local liked/seen quote caches — resetting taste signals to zero **without deleting the user's saved library, favorites, or reading progress**. New post-reset reading/listening immediately builds fresh taste.

---

## 3. Verification Results

| Check | Baseline | After |
|---|---|---|
| `npm test` (TAP full suite) | **178 tests: 158 pass / 20 fail** | **188 tests: 168 pass / 20 fail** (+10 new tests passing, **0 regressions**; identical 20 pre-existing failures) |
| New / updated tests (`header-smart-state`, `preferences-algo`, `widget-config-responsive`) | — | **14 / 14 pass** |
| `node scripts/verify-i18n.js` | OK (`3756` keys) | **OK — `en: 3777`, `tr: 3777`, runtime sync `3697` phrases, `0` leaks across `2605` fragments** |
| `node --check` (all modified/added JS/MJS) | Pass | **Pass (0 errors)** |
| `smart-banner.css` brace balance | Pass | **Pass (`b: 0, min: 0`)** |

---

## 4. Real-Device Test Checklist (Ahmed's Phone)

### Smart Header
1. **360px & portrait/landscape balance:** Open on a `360px`-wide viewport in Arabic RTL, English LTR, and Turkish LTR; confirm the transparent Kontrol logo is crisp, unclipped, aligned to the start edge, and clearly larger beside the 3 `44px` circular glass buttons.
2. **Per-page scroll policy:**
   - **Discover / Library:** Verify full logo at top, subtle compact on scroll past `48px` with zero layout jump, hides smoothly past `140px` scroll down, returns on scroll up or top.
   - **Podcast episode / show detail:** Confirm minimal visual and fast hide on scroll down (`>80px`), returns on scroll up.
   - **Settings / Security:** Confirm header stays permanently visible through full page scroll.
   - **Reader / Search / Assistant:** Confirm `.saad-header` hides cleanly without double headers.
3. **Keyboard & focus:** Focus any input field or open the soft keyboard while scrolled down; verify the header stays visible. Test TalkBack / keyboard tabbing into tucked header.
4. **Reduced motion & transparency:** Enable Android "Remove animations" and verify instant state transitions with no slide lag; verify readable frosted glass over light warm paper and dark Garnet surfaces.

### Optional Preferences Algorithm
1. **Settings toggle & transparency:** Open Settings → Personalized suggestions (owner & member profiles); verify toggle, privacy note, and reset button appear cleanly in `ar`/`en`/`tr` with `>=44px` targets.
2. **Kids profile isolation:** Switch to a Kids profile; verify personalization is completely disabled and `because_read` / `because_listened` labels never appear.
3. **Explainable labels & diversity:** Read/favorite a history book and listen to a tech podcast; return to Discover and Podcast Explore to confirm `«لأنك قرأت»` / `«لأنك استمعت»` / `«اكتشاف جديد»` badges appear and one category doesn't monopolize the top rail.
4. **Off & Reset safety:** Toggle OFF and confirm Discover falls back to neutral order (`SAAD picks` + `Neutral order` pill). Toggle back ON and tap **Reset preferences**; verify favorites, library, and reading progress are completely intact while suggestions reset until new post-reset activity happens.

---

## 5. Honest Limits

- **No browser/Playwright/device run in this environment:** Header visual proportions, actual Kontrol logo PNG aspect ratio on `360px`, `backdrop-filter` GPU frame pacing on mid-range Android WebView, and `visualViewport` keyboard behavior across Samsung/Gboard keyboards require real-device QA.
- **Podcast search overlay (`#search-page`) header policy:** `.saad-header` remains `hidden` on `search` to avoid double-stacking headers (preserving `tests/smart-banner-glass-footer.test.mjs`), while `#search-page`'s own `.search-topbar` remains stable visible.
- **Existing `saad-redesign.css` / `smart-banner.css` layering:** Kept surgical overrides in `smart-banner.css` rather than refactoring older header rules across `saad-app.css` / `saad-glass-v2.css` / `saad-redesign.css`.
- **Podcast suggestions pool:** On the Podcast Explore tab, suggestions rank shows currently loaded in `categoryCache` + current category results (no extra network fetches), so cross-topic suggestions expand as more categories are opened during a session.
- **Favorite/subscription reset semantics:** Because `Store.favorites` / `Store.podcastSubscriptions` do not store per-item timestamps, reset snapshots their current IDs in `excluded` locally; re-favoriting an excluded book only re-enters taste if it is removed from `excluded` or newly progressed after `resetAtMs` (future polish can un-exclude on re-favorite toggle).
- **Pre-existing 20 failing tests:** Unchanged from baseline (`158/20` → `168/20`), untouched.
