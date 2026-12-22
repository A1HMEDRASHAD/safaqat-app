import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("logout wipes every local trace of the account", () => {
  const wipe = read("www/js/logout-wipe.js");
  assert.match(wipe, /wipeAccountData/);
  assert.match(wipe, /localStorage\.clear\(\)/);
  assert.match(wipe, /deleteDatabase/);
  assert.match(wipe, /saad_vault_v3/);
  const fb = read("www/js/firebase-config.js");
  assert.match(fb, /wipeLocalAccountData/);
  const native = read("scripts/configure-android.mjs");
  for (const dir of ["local_books", "saad_cloud_offline", "saad_podcast_offline"]) {
    assert.ok(native.includes(dir), dir);
  }
  assert.match(native, /saad_security_prefs/);
  assert.match(native, /cancelAllWork/);
  const settings = read("www/js/settings-engine.js");
  assert.match(settings, /يرجع التطبيق جديدًا/);
  assert.match(settings, /location\.reload\(\)/);
});

test("entry page shows official logo, never the book icon, plus passkey sign-in", () => {
  const app = read("www/js/app.js");
  assert.match(app, /auth-page-logo/);
  assert.match(app, /1797766143408_ad3f2a06_251\.png/);
  assert.doesNotMatch(app, /auth-page-icon"><i data-lucide="book-open"/);
  assert.match(app, /btn-auth-passkey/);
  assert.match(app, /الدخول بمفتاح مرور/);
});

test("passkey uses Credential Manager natively with the app RP", () => {
  const pk = read("www/js/passkey-login.js");
  assert.match(pk, /app\.safaqatkitabiya\.com/);
  assert.match(pk, /passkeyGet/);
  assert.match(pk, /\/passkey\/login\/verify/);
  const native = read("scripts/configure-android.mjs");
  assert.match(native, /androidx\.credentials:credentials:1\.5\.0/);
  assert.match(native, /CredentialManager\.create/);
  const links = read("landing/.well-known/assetlinks.json");
  assert.match(links, /get_login_creds/);
  const totp = read("www/js/totp-ui.js");
  assert.doesNotMatch(totp, /native\?"":sec\("مفتاح مرور/);
});

test("email/password account must confirm email before app opens", () => {
  const app = read("www/js/app.js");
  assert.match(app, /emailVerificationPending/);
  assert.match(app, /btn-auth-verify-resend/);
  assert.match(app, /أكّد بريدك الإلكتروني/);
  const core = read("www/js/core-sync.js");
  assert.match(core, /emailVerified: firebaseUser\.emailVerified/);
  const fb = read("www/js/firebase-config.js");
  assert.match(fb, /auth\/email-check/);
  assert.match(fb, /sendEmailVerification/);
});

test("logout silences podcast immediately (Media3 + web + widget/tile)", () => {
  const wipe = read("www/js/logout-wipe.js");
  assert.match(wipe, /stopPlaybackForLogout/);
  assert.match(wipe, /podcastStop/);
  assert.match(wipe, /querySelectorAll\("audio, video"\)/);
  assert.match(wipe, /mediaSession\.playbackState = "none"/);
  const fb = read("www/js/firebase-config.js");
  const stopAt = fb.indexOf("await stopPlaybackForLogout()");
  const signOutAt = fb.indexOf("await signOut(auth)", stopAt);
  assert.ok(stopAt > -1 && signOutAt > stopAt, "playback stops before sign-out");
  const player = read("www/js/podcast-player.js");
  assert.match(player, /saad:logout-stop-playback/);
  const native = read("scripts/configure-android.mjs");
  assert.match(native, /stopPlaybackAndSelf/);
  assert.match(native, /player\.clearMediaItems\(\)/);
  assert.match(native, /stopService\(new android\.content\.Intent\(ctx, SaadMediaSessionService\.class\)\)/);
  assert.match(native, /NotificationManagerCompat\.from\(ctx\)\.cancelAll\(\)/);
  assert.match(native, /SaadWidgetDataStore\.updateAll\(ctx\)/);
  assert.match(native, /SaadQuickSettingsTileService\.refresh\(ctx\)/);
});
