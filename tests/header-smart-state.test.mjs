import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const js = fs.readFileSync(path.join(ROOT, "www/js/smart-banner.js"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "www/css/smart-banner.css"), "utf8");
const html = fs.readFileSync(path.join(ROOT, "www/index.html"), "utf8");

function loadBannerApi() {
  const win = {
    location: { search: "", hash: "#discover", pathname: "/" },
    scrollY: 0,
    innerHeight: 800,
    addEventListener() {},
    history: { pushState() {}, replaceState() {} },
    document: { querySelector: () => null }
  };
  const ctx = vm.createContext({
    window: win,
    location: win.location,
    URLSearchParams,
    document: win.document,
    history: win.history,
    MutationObserver: class { observe() {} },
    requestAnimationFrame: (fn) => fn(),
    setTimeout,
    console
  });
  vm.runInContext(js, ctx);
  return win.SaadSmartBanner;
}

test("smart header state machine: per-page policies (smart / minimal / stable / focus / hidden)", () => {
  const api = loadBannerApi();
  assert.ok(api, "window.SaadSmartBanner exposed");

  assert.deepEqual(
    JSON.parse(JSON.stringify(api.parseRoute({ search: "", hash: "#episode/ep-42" }))),
    { page: "episode", id: "ep-42" }
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(api.parseRoute({ search: "", hash: "#podcast/show-7" }))),
    { page: "podcast", id: "show-7" }
  );

  // Discover / Library: smart
  assert.equal(api.classifyPagePolicy({ page: "home", id: "" }), "smart");
  assert.equal(api.classifyPagePolicy({ page: "discover", id: "" }), "smart");
  assert.equal(api.classifyPagePolicy({ page: "library", id: "" }), "smart");
  assert.equal(api.classifyPagePolicy({ page: "podcast", id: "" }), "smart");

  // Reader / Search overlay / Assistant: hidden
  assert.equal(api.classifyPagePolicy({ page: "discover", id: "" }, { readerOpen: true }), "hidden");
  assert.equal(api.classifyPagePolicy({ page: "search", id: "" }), "hidden");
  assert.equal(api.classifyPagePolicy({ page: "discover", id: "" }, { searchOverlay: true }), "hidden");
  assert.equal(api.classifyPagePolicy({ page: "assistant", id: "" }), "hidden");

  // Podcast full page / episode: minimal auto-hide
  assert.equal(api.classifyPagePolicy({ page: "episode", id: "e1" }), "minimal");
  assert.equal(api.classifyPagePolicy({ page: "podcast", id: "s1" }), "minimal");
  assert.equal(api.classifyPagePolicy({ page: "podcast", id: "" }, { podcastFull: true }), "minimal");

  // Settings / Security: stable visible
  assert.equal(api.classifyPagePolicy({ page: "settings", id: "" }), "stable");
  assert.equal(api.classifyPagePolicy({ page: "security", id: "" }), "stable");

  // Auth / checkout: focus
  assert.equal(api.classifyPagePolicy({ page: "login", id: "" }), "focus");
  assert.equal(api.classifyPagePolicy({ page: "account", id: "cart" }), "focus");
});

test("smart header scroll hysteresis, tucking, minimal fast hide, stable lock, and focus/keyboard guard", () => {
  const api = loadBannerApi();

  // Discover smart scroll cycle: full -> compact -> tucked -> scroll up -> top
  let s = { lastY: 0, compact: false, tucked: false, policy: "smart" };
  let n = api.stepScrollState(s, 60);
  assert.equal(n.compact, true);
  assert.equal(n.tucked, false);
  assert.equal(api.computeBannerMode({ route: { page: "discover", id: "" }, ...n }), "compact");

  n = api.stepScrollState(n, 200);
  assert.equal(n.tucked, true);
  assert.equal(api.computeBannerMode({ route: { page: "discover", id: "" }, ...n }), "tucked");

  // Scroll up shows it again
  n = api.stepScrollState({ ...n, policy: "smart" }, 180);
  assert.equal(n.tucked, false);
  assert.equal(api.computeBannerMode({ route: { page: "discover", id: "" }, ...n }), "compact");

  // Back near top restores full logo hero
  n = api.stepScrollState({ ...n, policy: "smart" }, 10);
  assert.equal(n.compact, false);
  assert.equal(n.tucked, false);
  assert.equal(api.computeBannerMode({ route: { page: "discover", id: "" }, ...n }), "full");

  // Minimal podcast episode page tucks earlier (y>80, d>6)
  const ep = api.stepScrollState({ lastY: 70, compact: true, tucked: false, policy: "minimal" }, 95);
  assert.equal(ep.tucked, true);
  assert.equal(api.computeBannerMode({ route: { page: "episode", id: "1" }, ...ep }), "tucked");

  // Settings stays stable visible even after scrolling far down
  const st = api.stepScrollState({ lastY: 100, compact: true, tucked: false, policy: "stable" }, 500);
  assert.equal(st.tucked, false);
  assert.equal(api.computeBannerMode({ route: { page: "settings", id: "" }, ...st }), "stable");

  // Keyboard or search/input focus keeps header visible even on smart/minimal scroll down
  const kb = api.stepScrollState({ lastY: 150, compact: true, tucked: true, policy: "smart", keyboardOpen: true }, 320);
  assert.equal(kb.tucked, false);
  assert.equal(api.computeBannerMode({ route: { page: "discover", id: "" }, tucked: true, inputFocused: true }), "full");
  assert.equal(api.computeBannerMode({ route: { page: "episode", id: "1" }, tucked: true, headerFocused: true }), "minimal");
});

test("smart header CSS keeps official Kontrol logo only, bigger, 360px safe, zero layout jump, reduced-motion", () => {
  // Official Kontrol logo URL untouched & logo-only inside header-brand
  assert.match(html, /id="banner-logo-img"[^>]*src="https:\/\/api\.safaqatkitabiya\.com\/public\/brand\/1797766143408_ad3f2a06_251\.png"/);
  const brandMatch = html.match(/<a id="banner-logo-link"[\s\S]*?<\/a>/);
  assert.ok(brandMatch);
  assert.doesNotMatch(brandMatch[0], /<span|logo-mark-text/, "header brand must stay logo-only");

  // Constant flow height (no min-block-size shrink on .saad-header during compact scroll)
  assert.doesNotMatch(css, /\[data-banner-mode="compact"\]\s*\.saad-header\s*\.header-inner\s*\{[^}]*min-block-size/);
  assert.match(css, /scroll-padding-top:/);
  assert.match(css, /transition:transform 260ms/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(css, /prefers-reduced-transparency:reduce/);

  // LTR & RTL safe logo alignment + transparent bg
  assert.match(css, /html\[dir="ltr"\] \.saad-header \.header-logo-img\{object-position:left center!important\}/);
  assert.match(css, /\.saad-header \.header-logo-img\{object-position:right center!important;background:transparent!important/);

  // 360px safe: full 58px logo height at <=380px (no 54px downgrade) + 44px touch buttons
  const narrowBlock = css.match(/@media\(max-width:380px\)\{([\s\S]*?)\n\}/);
  assert.ok(narrowBlock);
  assert.match(narrowBlock[1], /\.saad-header \.header-brand\{height:58px!important;max-width:none!important\}/);
  assert.match(css, /min-width:44px;min-height:44px/);
});
