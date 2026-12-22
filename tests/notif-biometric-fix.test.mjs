import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import {
  resolveNotificationTarget,
  extractNotificationImageUrl,
  safeExternalHttpsUrl,
  generateGeneralNotifId,
  sanitizeInternalRoute,
  NotificationsBridge
} from "../www/js/native-bridge.js";
import {
  resolveFatefulGateMode,
  requireFatefulActionGate,
  isBiometricLockEnabled,
  setUnifiedBiometricLock
} from "../www/js/fateful-gate.js";

function withMockWindow(mockWin, fn) {
  const prevWin = globalThis.window;
  const prevLS = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  globalThis.window = mockWin;
  const finish = () => {
    globalThis.window = prevWin;
    globalThis.localStorage = prevLS;
  };
  try {
    const out = fn(store);
    if (out && typeof out.then === "function") {
      return out.finally(finish);
    }
    finish();
    return out;
  } catch (err) {
    finish();
    throw err;
  }
}

test("notification target resolution: internal routes, IDs, saad://, external https, and dangerous schemes", () => {
  // Internal route first
  assert.deepEqual(
    resolveNotificationTarget({ route: "/book/abc", url: "https://example.com" }),
    { kind: "internal", route: "book/abc" }
  );
  assert.deepEqual(
    resolveNotificationTarget({ route: "podcast?tab=inbox" }),
    { kind: "internal", route: "podcast?tab=inbox" }
  );
  // Leading // rejected cleanly
  assert.equal(sanitizeInternalRoute("//book/abc"), "");

  // IDs (valid IDs accepted; whitespace/traversal rejected)
  assert.deepEqual(resolveNotificationTarget({ bookId: "b-1" }), { kind: "internal", route: "book/b-1" });
  assert.deepEqual(resolveNotificationTarget({ bookId: "b 1" }), { kind: "none" });
  assert.deepEqual(resolveNotificationTarget({ bookId: "../secret" }), { kind: "none" });
  assert.deepEqual(resolveNotificationTarget({ episodeId: "ep-7" }), { kind: "internal", route: "episode/ep-7" });
  assert.deepEqual(resolveNotificationTarget({ podcastId: "pod-2" }), { kind: "internal", route: "podcast/pod-2" });

  // saad:// and safaqat host
  assert.deepEqual(
    resolveNotificationTarget({ link: "saad://book/42" }),
    { kind: "internal", route: "book/42" }
  );
  assert.deepEqual(
    resolveNotificationTarget({ url: "https://app.safaqatkitabiya.com/episode/e9" }),
    { kind: "internal", route: "episode/e9" }
  );
  assert.deepEqual(
    resolveNotificationTarget({ link: "/book/local-path" }),
    { kind: "internal", route: "book/local-path" }
  );

  // External https via data.url AND data.link (including APK download links on api host)
  assert.deepEqual(
    resolveNotificationTarget({ url: "https://example.com/update" }),
    { kind: "external", url: "https://example.com/update" }
  );
  assert.deepEqual(
    resolveNotificationTarget({ link: "https://github.com/A1HMEDRASHAD/safaqat-app/releases/latest" }),
    { kind: "external", url: "https://github.com/A1HMEDRASHAD/safaqat-app/releases/latest" }
  );
  assert.deepEqual(
    resolveNotificationTarget({ link: "https://api.safaqatkitabiya.com/public/apk/saad-1.4.3.apk" }),
    { kind: "external", url: "https://api.safaqatkitabiya.com/public/apk/saad-1.4.3.apk" }
  );

  // Dangerous or non-https schemes rejected completely
  for (const bad of [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "intent://scan/#Intent;scheme=zxing;end",
    "data:text/html,<script>alert(1)</script>",
    "content://media/external/file/1",
    "http://insecure.example.com/page",
    "//evil.example.com/phish",
    "vbscript:msgbox(1)"
  ]) {
    assert.deepEqual(resolveNotificationTarget({ url: bad }), { kind: "none" }, `url should reject ${bad}`);
    assert.deepEqual(resolveNotificationTarget({ link: bad }), { kind: "none" }, `link should reject ${bad}`);
    assert.equal(safeExternalHttpsUrl(bad), "", `safeExternalHttpsUrl should reject ${bad}`);
  }

  // Empty / dangerous route doesn't shadow valid link
  assert.deepEqual(
    resolveNotificationTarget({ route: "javascript:alert(1)", link: "https://example.com/ok" }),
    { kind: "external", url: "https://example.com/ok" }
  );
});

test("notification image extraction prefers data.imageUrl/coverUrl/image and enforces https", () => {
  assert.equal(
    extractNotificationImageUrl({ data: { imageUrl: "https://cdn.example.com/a.jpg", coverUrl: "https://cdn.example.com/b.jpg" } }),
    "https://cdn.example.com/a.jpg"
  );
  assert.equal(
    extractNotificationImageUrl({ data: { coverUrl: "https://cdn.example.com/b.jpg", image: "https://cdn.example.com/c.jpg" } }),
    "https://cdn.example.com/b.jpg"
  );
  assert.equal(
    extractNotificationImageUrl({ data: { image: "https://cdn.example.com/c.jpg" } }),
    "https://cdn.example.com/c.jpg"
  );
  assert.equal(
    extractNotificationImageUrl({ image: "https://cdn.example.com/top.png", data: {} }),
    "https://cdn.example.com/top.png"
  );
  assert.equal(
    extractNotificationImageUrl({ data: { imageUrl: "http://insecure.example.com/x.jpg", image: "javascript:alert(1)" } }),
    ""
  );
  assert.equal(extractNotificationImageUrl({ data: {} }), "");
});

test("foreground showLocal uses native rich notification first, falls back to LocalNotifications with route+link, avoids ID collisions", async () => {
  const id = generateGeneralNotifId();
  assert.ok(id >= 20000, `expected notif id >= 20000, got ${id}`);
  assert.ok(![1001, 4109, 8300, 9300].includes(id));

  let richArgs = null;
  let scheduled = null;
  await withMockWindow({
    Capacitor: {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        SaadNative: {
          showRichNotification: async (args) => {
            richArgs = args;
            return { shown: true, withImage: true, id: args.id };
          }
        },
        LocalNotifications: {
          checkPermissions: async () => ({ display: "granted" }),
          schedule: async (p) => { scheduled = p; }
        }
      }
    }
  }, async () => {
    const ok = await NotificationsBridge.showLocal({
      title: "إصدار جديد",
      body: "اضغط للتحديث",
      route: "",
      link: "https://example.com/release",
      imageUrl: "https://cdn.example.com/banner.png"
    });
    assert.equal(ok, true);
    assert.equal(richArgs.imageUrl, "https://cdn.example.com/banner.png");
    assert.equal(richArgs.link, "https://example.com/release");
    assert.equal(richArgs.route, "");
    assert.ok(richArgs.id >= 20000);
    assert.equal(scheduled, null, "should not double-display when native rich notification succeeded");
  });

  // Fallback when native rich notification fails
  await withMockWindow({
    Capacitor: {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        SaadNative: {
          showRichNotification: async () => ({ shown: false, reason: "notify_failed" })
        },
        LocalNotifications: {
          checkPermissions: async () => ({ display: "granted" }),
          schedule: async (p) => { scheduled = p; }
        }
      }
    }
  }, async () => {
    const ok = await NotificationsBridge.showLocal({
      title: "خبر",
      body: "تفاصيل",
      route: "/book/b1",
      link: "https://example.com/more",
      imageUrl: "https://cdn.example.com/banner.png"
    });
    assert.equal(ok, true);
    assert.equal(scheduled.notifications.length, 1);
    assert.equal(scheduled.notifications[0].channelId, "saad_general_updates");
    assert.deepEqual(scheduled.notifications[0].extra, {
      route: "book/b1",
      link: "https://example.com/more"
    });
    assert.ok(scheduled.notifications[0].id >= 20000);
  });

  // Dangerous links stripped from extra before scheduling
  scheduled = null;
  await withMockWindow({
    Capacitor: {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        LocalNotifications: {
          checkPermissions: async () => ({ display: "granted" }),
          schedule: async (p) => { scheduled = p; }
        }
      }
    }
  }, async () => {
    const ok = await NotificationsBridge.showLocal({
      title: "اختبار",
      body: "رابط مرفوض",
      route: "javascript:alert(1)",
      link: "file:///etc/passwd"
    });
    assert.equal(ok, true);
    assert.deepEqual(scheduled.notifications[0].extra, {});
  });
});

test("notification tap dispatch respects biometric gateAfterUnlock and cold-start pending target", async () => {
  const listeners = { local: null, pushAction: null, pushRecv: null, native: null };
  const navigated = [];
  const openedExternal = [];
  let unlocked = false;
  let queued = null;

  await withMockWindow({
    SaadBiometricPrivacy: {
      gateAfterUnlock: (fn) => {
        if (unlocked) { fn(); return false; }
        queued = fn;
        return true;
      }
    },
    Capacitor: {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        LocalNotifications: {
          createChannel: async () => {},
          addListener: (ev, fn) => { if (ev === "localNotificationActionPerformed") listeners.local = fn; }
        },
        PushNotifications: {
          checkPermissions: async () => ({ receive: "denied" }),
          addListener: (ev, fn) => {
            if (ev === "pushNotificationActionPerformed") listeners.pushAction = fn;
            if (ev === "pushNotificationReceived") listeners.pushRecv = fn;
          }
        },
        SaadNative: {
          addListener: (ev, fn) => { if (ev === "nativeEvent") listeners.native = fn; },
          consumePendingNotificationTarget: async () => ({
            hasTarget: true,
            route: "",
            link: "https://example.com/cold-start"
          }),
          openExternalUrl: async ({ url }) => {
            openedExternal.push(url);
            return { opened: true };
          }
        }
      }
    }
  }, async () => {
    const mod = await import(`../www/js/native-bridge.js?test-tap=${Date.now()}`);
    await mod.NotificationsBridge.init({
      onNavigateRoute: (r) => navigated.push(r)
    });
    // Cold-start external link must wait behind biometric gate
    assert.deepEqual(openedExternal, []);
    assert.equal(typeof queued, "function");
    unlocked = true;
    queued();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(openedExternal, ["https://example.com/cold-start"]);

    // Local tap with external link
    listeners.local({ notification: { extra: { link: "https://example.com/local" } } });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(openedExternal.at(-1), "https://example.com/local");

    // Push tap with data.link internal path
    listeners.pushAction({ notification: { data: { link: "/book/b77" } } });
    assert.equal(navigated.at(-1), "book/b77");

    // Native rich notification warm tap
    listeners.native({ type: "notificationTapped", route: "settings", link: "" });
    assert.equal(navigated.at(-1), "settings");
  });
});

test("biometric gate decision matrix covers every case and fails closed", () => {
  assert.equal(
    resolveFatefulGateMode({ biometricEnabled: true, totpStatus: { totpEnabled: true }, hasPassword: true }),
    "biometric"
  );
  assert.equal(
    resolveFatefulGateMode({ biometricEnabled: false, totpStatus: { totpEnabled: true }, hasPassword: true }),
    "totp"
  );
  assert.equal(
    resolveFatefulGateMode({ biometricEnabled: false, totpStatus: { totpEnabled: false, enabled: true }, hasGoogle: true }),
    "totp"
  );
  assert.equal(
    resolveFatefulGateMode({ biometricEnabled: false, totpStatus: { totpEnabled: false, enabled: false }, hasPassword: true }),
    "reauth"
  );
  assert.equal(
    resolveFatefulGateMode({ biometricEnabled: false, totpStatus: { totpEnabled: false, enabled: false }, hasGoogle: true }),
    "reauth"
  );
  assert.equal(
    resolveFatefulGateMode({ biometricEnabled: false, totpStatus: null, totpStatusError: true, hasPassword: true }),
    "error"
  );
  assert.equal(
    resolveFatefulGateMode({ biometricEnabled: false, totpStatus: { totpEnabled: false, enabled: false }, hasPassword: false, hasGoogle: false }),
    "blocked"
  );
});

test("requireFatefulActionGate executes biometric, fresh TOTP, re-auth, and aborts on cancel", async () => {
  // 1. Biometric enabled -> biometric prompt passes
  let bioCalls = 0;
  let res = await requireFatefulActionGate({
    action: "delete_account",
    biometricEnabled: true,
    authenticateBiometric: async () => { bioCalls++; }
  });
  assert.equal(res.ok, true);
  assert.equal(res.method, "biometric");
  assert.equal(bioCalls, 1);

  // 2. Biometric cancel -> aborts with Arabic message
  res = await requireFatefulActionGate({
    action: "delete_account",
    biometricEnabled: true,
    authenticateBiometric: async () => { throw new Error("cancel"); }
  });
  assert.equal(res.ok, false);
  assert.equal(res.method, "biometric");
  assert.match(res.message, /[\u0600-\u06FF]/);

  // 3. Biometric disabled + TOTP enabled -> MUST require fresh code (even if status.verified === true!)
  let promptedTotp = false;
  res = await requireFatefulActionGate({
    action: "change_email",
    biometricEnabled: false,
    fetchTotpStatus: async () => ({ enabled: true, totpEnabled: true, verified: true }),
    promptTotpCode: async ({ verifyTotpCode }) => {
      promptedTotp = true;
      await verifyTotpCode("123456");
      return { ok: true, code: "123456" };
    },
    verifyTotpCode: async (code) => {
      assert.equal(code, "123456");
      return { ok: true };
    }
  });
  assert.equal(promptedTotp, true);
  assert.equal(res.ok, true);
  assert.equal(res.method, "totp");

  // 4. Biometric disabled + TOTP enabled + cancel -> aborts
  res = await requireFatefulActionGate({
    action: "change_email",
    biometricEnabled: false,
    fetchTotpStatus: async () => ({ enabled: true, totpEnabled: true }),
    promptTotpCode: async () => ({ ok: false, reason: "canceled" })
  });
  assert.equal(res.ok, false);
  assert.equal(res.method, "totp");

  // 5. Biometric disabled + no TOTP + password -> re-auth
  let reauthPass = "";
  res = await requireFatefulActionGate({
    action: "delete_account",
    biometricEnabled: false,
    hasPassword: true,
    presetPassword: "secret",
    fetchTotpStatus: async () => ({ enabled: false, totpEnabled: false }),
    reauthenticate: async ({ password }) => { reauthPass = password; }
  });
  assert.equal(res.ok, true);
  assert.equal(res.method, "reauth");
  assert.equal(reauthPass, "secret");

  // 6. Biometric disabled + /totp/status fails -> fail closed!
  res = await requireFatefulActionGate({
    action: "delete_account",
    biometricEnabled: false,
    hasPassword: true,
    fetchTotpStatus: async () => { throw new Error("network"); }
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, "status_unavailable");

  // 7. Biometric disabled + no TOTP + no provider -> blocked!
  res = await requireFatefulActionGate({
    action: "delete_account",
    biometricEnabled: false,
    hasPassword: false,
    hasGoogle: false,
    fetchTotpStatus: async () => ({ enabled: false, totpEnabled: false })
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, "no_verification_method");
});

test("setUnifiedBiometricLock keeps native lock, pref, and credential in sync and leaves unchanged on cancel", async () => {
  await withMockWindow({ dispatchEvent: () => {}, CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i?.detail; } } }, async (store) => {
    let nativeEnabled = false;
    let prefVal = false;
    const fakePlugin = {
      securityGetStatus: async () => ({ biometricLockEnabled: nativeEnabled }),
      securitySetBiometricLock: async ({ enabled }) => {
        if (enabled === "fail") return { success: false, reason: "canceled" };
        nativeEnabled = enabled;
        return { success: true, reason: "" };
      }
    };
    const fakeBio = {
      hasCredential: (sc) => store.has(`saad_bio_cred_v2_${sc}`),
      removeCredential: (sc) => store.delete(`saad_bio_cred_v2_${sc}`)
    };

    // Enable succeeds -> native + pref + cred all ON
    const on = await setUnifiedBiometricLock(true, {
      nativePlugin: fakePlugin,
      biometrics: fakeBio,
      updatePrefs: async ({ appBiometricLock }) => { prefVal = appBiometricLock; }
    });
    assert.equal(on.ok, true);
    assert.equal(nativeEnabled, true);
    assert.equal(prefVal, true);
    assert.equal(store.get("saad_bio_cred_v2_app"), "native_biometric_enabled");
    assert.equal(await isBiometricLockEnabled({ nativePlugin: fakePlugin }), true);

    // Disable canceled -> NOTHING changes!
    const cancelPlugin = {
      securitySetBiometricLock: async () => ({ success: false, reason: "canceled" })
    };
    const cancelled = await setUnifiedBiometricLock(false, {
      nativePlugin: cancelPlugin,
      biometrics: fakeBio,
      updatePrefs: async ({ appBiometricLock }) => { prefVal = appBiometricLock; }
    });
    assert.equal(cancelled.ok, false);
    assert.equal(nativeEnabled, true);
    assert.equal(prefVal, true);
    assert.equal(store.get("saad_bio_cred_v2_app"), "native_biometric_enabled");

    // Disable succeeds -> native + pref + cred all OFF
    const off = await setUnifiedBiometricLock(false, {
      nativePlugin: fakePlugin,
      biometrics: fakeBio,
      updatePrefs: async ({ appBiometricLock }) => { prefVal = appBiometricLock; }
    });
    assert.equal(off.ok, true);
    assert.equal(nativeEnabled, false);
    assert.equal(prefVal, false);
    assert.equal(store.has("saad_bio_cred_v2_app"), false);
    assert.equal(await isBiometricLockEnabled({ nativePlugin: fakePlugin }), false);
  });
});

test("delete-account gate order and fateful actions wired in settings-engine.js & totp-ui.js", () => {
  const settings = fs.readFileSync(new URL("../www/js/settings-engine.js", import.meta.url), "utf8");
  const totp = fs.readFileSync(new URL("../www/js/totp-ui.js", import.meta.url), "utf8");
  const bio = fs.readFileSync(new URL("../www/js/modules/biometric-privacy.js", import.meta.url), "utf8");
  const cfg = fs.readFileSync(new URL("../scripts/configure-android.mjs", import.meta.url), "utf8");

  // Delete-account order: typed «حذف» -> requireFatefulActionGate -> deleteCurrentAccount
  const submit = settings.slice(settings.indexOf('form-delete-account")?.addEventListener'));
  const idxConfirm = submit.indexOf('confirmInput.value.trim() !== "حذف"');
  const idxGate = submit.indexOf("requireFatefulActionGate");
  const idxDelete = submit.indexOf("deleteCurrentAccount");
  assert.ok(idxConfirm >= 0 && idxGate > idxConfirm && idxDelete > idxGate);
  assert.match(submit, /alreadyReauthenticated/);

  // Revoke device gated
  const revoke = settings.slice(settings.indexOf("[data-revoke-device]"));
  assert.ok(revoke.indexOf("requireFatefulActionGate") > 0);
  assert.ok(revoke.indexOf("requireFatefulActionGate") < revoke.indexOf("BridgeClient.revokeDevice"));

  // totp-ui uses unified toggle + gate on email, password, disable TOTP, regenerate codes
  assert.match(totp, /setUnifiedBiometricLock/);
  assert.match(totp, /action:"change_email"/);
  assert.match(totp, /action:"change_password"/);
  assert.match(totp, /action:"disable_totp"/);
  assert.match(totp, /action:"regenerate_recovery_codes"/);

  // biometric-privacy syncs via unified toggle + clears on auto-disable
  assert.match(bio, /setUnifiedBiometricLock/);
  assert.match(bio, /syncBiometricCredentialMarker\(false/);
  assert.match(bio, /updatePreferences\(\{ appBiometricLock: false \}\)/);

  // configure-android.mjs exposes new SaadNative methods safely
  assert.match(cfg, /public void openExternalUrl\(PluginCall call\)/);
  assert.match(cfg, /public void showRichNotification\(PluginCall call\)/);
  assert.match(cfg, /public void consumePendingNotificationTarget\(PluginCall call\)/);
  assert.match(cfg, /RICH_NOTIF_ID_BASE = 20000/);
  assert.match(cfg, /BigPictureStyle/);
  assert.match(cfg, /public static final String GENERAL = "saad_general_updates"/);
  assert.match(cfg, /bigLargeIcon\(\(Bitmap\) null\)/);
});
