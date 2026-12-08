import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const ANDROID_DIR = path.join(ROOT_DIR, "android");
const APP_DIR = path.join(ANDROID_DIR, "app");
const MAIN_DIR = path.join(APP_DIR, "src", "main");
const JAVA_PKG_DIR = path.join(MAIN_DIR, "java", "com", "safaqatkitabiya", "saad");
const RES_DIR = path.join(MAIN_DIR, "res");

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

/* ============================================================================
 * 1. توليد إضافة أندرويد الأصلية SaadNativePlugin.java
 *    (FLAG_SECURE + FLAG_KEEP_SCREEN_ON + BiometricPrompt + FCM Topics + PDF/EPUB/TXT)
 * ========================================================================== */
function writeSaadNativePlugin() {
  ensureDir(JAVA_PKG_DIR);

  const javaCode = `package com.safaqatkitabiya.saad;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.WindowManager;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.messaging.FirebaseMessaging;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.Locale;
import java.util.concurrent.Executor;

@CapacitorPlugin(name = "SaadNative")
public class SaadNativePlugin extends Plugin {

    private static final int MAX_IMPORT_BYTES = 65 * 1024 * 1024; // 65 MB
    private static volatile SaadNativePlugin activeInstance = null;
    private static volatile JSObject pendingFilePayload = null;

    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    /* ------------------------------------------------------------------------
     * 1. حماية الكتب السحابية حصرياً (FLAG_SECURE) على مستوى نافذة أندرويد
     * ---------------------------------------------------------------------- */
    @PluginMethod
    public void setScreenshotProtection(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                if (enabled) {
                    activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                } else {
                    activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                }
                JSObject ret = new JSObject();
                ret.put("enabled", enabled);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Failed to toggle FLAG_SECURE: " + e.getMessage());
            }
        });
    }

    /* ------------------------------------------------------------------------
     * 2. إبقاء الشاشة مضاءة أثناء القراءة (FLAG_KEEP_SCREEN_ON)
     * ---------------------------------------------------------------------- */
    @PluginMethod
    public void setKeepAwake(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                if (enabled) {
                    activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
                JSObject ret = new JSObject();
                ret.put("enabled", enabled);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Failed to toggle FLAG_KEEP_SCREEN_ON: " + e.getMessage());
            }
        });
    }

    /* ------------------------------------------------------------------------
     * 3. التحقق من توفر البصمة الحيوية وقفل الجهاز (Android BiometricPrompt)
     * ---------------------------------------------------------------------- */
    @PluginMethod
    public void isBiometricAvailable(PluginCall call) {
        try {
            int authenticators = getAllowedAuthenticators();
            int status = BiometricManager.from(getContext()).canAuthenticate(authenticators);
            JSObject ret = new JSObject();
            ret.put("available", status == BiometricManager.BIOMETRIC_SUCCESS);
            ret.put("status", status);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("available", false);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void authenticateBiometric(PluginCall call) {
        Activity activity = getActivity();
        if (!(activity instanceof FragmentActivity)) {
            call.reject("FragmentActivity required for BiometricPrompt");
            return;
        }

        String title = call.getString("title", "منصة ص محمية");
        String subtitle = call.getString("subtitle", "تحقق ببصمة جهازك للمتابعة");
        String negativeText = call.getString("negativeText", "إلغاء");

        FragmentActivity fragmentActivity = (FragmentActivity) activity;
        fragmentActivity.runOnUiThread(() -> {
            try {
                Executor executor = ContextCompat.getMainExecutor(fragmentActivity);
                BiometricPrompt prompt = new BiometricPrompt(
                    fragmentActivity,
                    executor,
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                            super.onAuthenticationSucceeded(result);
                            JSObject ret = new JSObject();
                            ret.put("verified", true);
                            call.resolve(ret);
                        }

                        @Override
                        public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                            super.onAuthenticationError(errorCode, errString);
                            call.reject(errString.toString(), String.valueOf(errorCode));
                        }

                        @Override
                        public void onAuthenticationFailed() {
                            super.onAuthenticationFailed();
                        }
                    }
                );

                BiometricPrompt.PromptInfo.Builder infoBuilder = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(title)
                    .setSubtitle(subtitle);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    infoBuilder.setAllowedAuthenticators(getAllowedAuthenticators());
                } else {
                    infoBuilder.setAllowedAuthenticators(
                        BiometricManager.Authenticators.BIOMETRIC_STRONG
                            | BiometricManager.Authenticators.BIOMETRIC_WEAK
                    );
                    infoBuilder.setNegativeButtonText(negativeText);
                }

                prompt.authenticate(infoBuilder.build());
            } catch (Exception e) {
                call.reject("Biometric prompt failed: " + e.getMessage());
            }
        });
    }

    private int getAllowedAuthenticators() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return BiometricManager.Authenticators.BIOMETRIC_STRONG
                | BiometricManager.Authenticators.BIOMETRIC_WEAK
                | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
        }
        return BiometricManager.Authenticators.BIOMETRIC_STRONG
            | BiometricManager.Authenticators.BIOMETRIC_WEAK;
    }

    /* ------------------------------------------------------------------------
     * 4. الاشتراك التلقائي في قنوات إشعارات Firebase Cloud Messaging (FCM)
     * ---------------------------------------------------------------------- */
    @PluginMethod
    public void subscribeToTopic(PluginCall call) {
        String topic = call.getString("topic", "new_books");
        if (topic == null || topic.trim().isEmpty()) {
            call.reject("Topic is required");
            return;
        }
        try {
            FirebaseMessaging.getInstance()
                .subscribeToTopic(topic.trim())
                .addOnCompleteListener(task -> {
                    JSObject ret = new JSObject();
                    ret.put("subscribed", task.isSuccessful());
                    ret.put("topic", topic.trim());
                    call.resolve(ret);
                });
        } catch (Exception e) {
            call.reject("FCM topic subscription failed: " + e.getMessage());
        }
    }

    /* ------------------------------------------------------------------------
     * 5. استقبال ملفات PDF / EPUB / TXT من الهاتف والواتساب (فتح بواسطة SAAD)
     * ---------------------------------------------------------------------- */
    @PluginMethod
    public void consumePendingFile(PluginCall call) {
        JSObject payload = pendingFilePayload;
        pendingFilePayload = null;
        if (payload != null) {
            call.resolve(payload);
        } else {
            JSObject empty = new JSObject();
            empty.put("hasFile", false);
            call.resolve(empty);
        }
    }

    public static void handleIntentFromActivity(Activity activity, Intent intent, boolean isColdStart) {
        if (activity == null || intent == null) return;

        String action = intent.getAction();
        Uri uri = null;

        if (Intent.ACTION_VIEW.equals(action)) {
            uri = intent.getData();
        } else if (Intent.ACTION_SEND.equals(action)) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                uri = intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
            } else {
                @SuppressWarnings("deprecation")
                Uri legacyUri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                uri = legacyUri;
            }
        }

        if (uri == null) return;

        String scheme = uri.getScheme();
        if (scheme == null) return;
        String lowerScheme = scheme.toLowerCase(Locale.ROOT);
        if (!"content".equals(lowerScheme) && !"file".equals(lowerScheme)) {
            return;
        }

        final Uri finalUri = uri;
        final String fallbackMime = intent.getType();

        new Thread(() -> {
            JSObject payload = readIncomingUri(activity, finalUri, fallbackMime);
            if (payload == null) return;

            if (isColdStart || activeInstance == null) {
                pendingFilePayload = payload;
            } else {
                SaadNativePlugin inst = activeInstance;
                if (inst != null) {
                    inst.emitIncomingFile(payload);
                } else {
                    pendingFilePayload = payload;
                }
            }
        }).start();
    }

    private void emitIncomingFile(JSObject payload) {
        Activity act = getActivity();
        if (act == null) {
            pendingFilePayload = payload;
            return;
        }
        act.runOnUiThread(() -> notifyListeners("incomingFile", payload, true));
    }

    private static JSObject readIncomingUri(Activity activity, Uri uri, String fallbackMime) {
        try {
            ContentResolver cr = activity.getContentResolver();
            String mimeType = cr.getType(uri);
            if (mimeType == null || mimeType.trim().isEmpty()) {
                mimeType = fallbackMime != null ? fallbackMime : "application/octet-stream";
            }

            String fileName = queryDisplayName(cr, uri);
            if (fileName == null || fileName.trim().isEmpty()) {
                String seg = uri.getLastPathSegment();
                fileName = (seg != null && !seg.trim().isEmpty()) ? seg : ("book_" + System.currentTimeMillis() + ".pdf");
            }

            String lowerName = fileName.toLowerCase(Locale.ROOT);
            String lowerMime = mimeType.toLowerCase(Locale.ROOT);
            boolean supported =
                lowerName.endsWith(".pdf") || lowerMime.contains("pdf") ||
                lowerName.endsWith(".epub") || lowerMime.contains("epub") ||
                lowerName.endsWith(".txt") || lowerMime.startsWith("text/");

            if (!supported) return null;

            try (InputStream is = cr.openInputStream(uri)) {
                if (is == null) return null;
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buffer = new byte[16384];
                int read;
                int total = 0;
                while ((read = is.read(buffer)) != -1) {
                    total += read;
                    if (total > MAX_IMPORT_BYTES) {
                        return null;
                    }
                    baos.write(buffer, 0, read);
                }
                String base64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                JSObject payload = new JSObject();
                payload.put("hasFile", true);
                payload.put("name", fileName);
                payload.put("mimeType", mimeType);
                payload.put("size", total);
                payload.put("base64", base64);
                return payload;
            }
        } catch (Exception e) {
            return null;
        }
    }

    private static String queryDisplayName(ContentResolver cr, Uri uri) {
        Cursor cursor = null;
        try {
            cursor = cr.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null);
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) return cursor.getString(idx);
            }
        } catch (Exception ignored) {
        } finally {
            if (cursor != null) cursor.close();
        }
        return null;
    }
}
`;

  fs.writeFileSync(path.join(JAVA_PKG_DIR, "SaadNativePlugin.java"), javaCode, "utf8");
  console.log("[SAAD Android] Generated SaadNativePlugin.java.");
}

/* ============================================================================
 * 2. تحديث MainActivity.java لتسجيل SaadNativePlugin واستقبال الملفات الواردة
 * ========================================================================== */
function writeMainActivity() {
  ensureDir(JAVA_PKG_DIR);

  const mainActivityCode = `package com.safaqatkitabiya.saad;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SaadNativePlugin.class);
        super.onCreate(savedInstanceState);
        SaadNativePlugin.handleIntentFromActivity(this, getIntent(), true);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        SaadNativePlugin.handleIntentFromActivity(this, intent, false);
    }
}
`;

  fs.writeFileSync(path.join(JAVA_PKG_DIR, "MainActivity.java"), mainActivityCode, "utf8");
  console.log("[SAAD Android] Updated MainActivity.java.");
}

/* ============================================================================
 * 3. ضبط الألوان وأيقونة الإشعارات الرسمية وشاشة الإقلاع القرمزية
 * ========================================================================== */
function writeAndroidResources() {
  const valuesDir = path.join(RES_DIR, "values");
  const drawableDir = path.join(RES_DIR, "drawable");
  ensureDir(valuesDir);
  ensureDir(drawableDir);

  // بدون ic_launcher_background لأن capacitor-assets ينشئه في ic_launcher_background.xml
  const colorsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="saad_crimson">#9B1C1C</color>
    <color name="saad_crimson_dark">#7A1414</color>
    <color name="saad_crimson_accent">#C62828</color>
    <color name="colorPrimary">#9B1C1C</color>
    <color name="colorPrimaryDark">#7A1414</color>
    <color name="colorAccent">#C62828</color>
</resources>
`;
  fs.writeFileSync(path.join(valuesDir, "colors.xml"), colorsXml, "utf8");

  const notifIconXml = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M4,5.5C4,4.12 5.12,3 6.5,3H19.5C20.33,3 21,3.67 21,4.5V18.5C21,19.33 20.33,20 19.5,20H6.5C5.12,20 4,18.88 4,17.5V5.5ZM6.5,5C6.22,5 6,5.22 6,5.5V16.2C6.45,16.07 6.96,16 7.5,16H19V5H6.5ZM7.5,18C6.67,18 6,18.22 6,18.5C6,18.78 6.22,19 6.5,19H19V18H7.5ZM9,8H16V9.8H9V8ZM9,11.2H14.5V13H9V11.2Z" />
</vector>
`;
  fs.writeFileSync(path.join(drawableDir, "ic_stat_saad.xml"), notifIconXml, "utf8");

  const stylesPath = path.join(valuesDir, "styles.xml");
  if (fs.existsSync(stylesPath)) {
    let styles = fs.readFileSync(stylesPath, "utf8");
    if (!styles.includes("android:statusBarColor")) {
      styles = styles.replace(
        /(<style\s+name="AppTheme\.NoActionBar"[^>]*>)/,
        `$1\n        <item name="android:statusBarColor">@color/saad_crimson</item>\n        <item name="android:windowBackground">@color/saad_crimson</item>`
      );
      fs.writeFileSync(stylesPath, styles, "utf8");
    }
  }

  console.log("[SAAD Android] Configured colors.xml, styles.xml, and ic_stat_saad.xml.");
}

/* ============================================================================
 * 4. تحديث AndroidManifest.xml بالصلاحيات والروابط العميقة وفتح PDF/EPUB/TXT
 * ========================================================================== */
function patchAndroidManifest() {
  const manifestPath = path.join(MAIN_DIR, "AndroidManifest.xml");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`AndroidManifest.xml not found at ${manifestPath}`);
  }

  let xml = fs.readFileSync(manifestPath, "utf8");

  const requiredPermissions = [
    "android.permission.INTERNET",
    "android.permission.ACCESS_NETWORK_STATE",
    "android.permission.WAKE_LOCK",
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
    "android.permission.POST_NOTIFICATIONS",
    "android.permission.USE_BIOMETRIC",
    "android.permission.VIBRATE"
  ];

  const missingPerms = requiredPermissions.filter((p) => !xml.includes(`android:name="${p}"`));
  if (missingPerms.length > 0) {
    const permBlock = missingPerms
      .map((p) => `    <uses-permission android:name="${p}" />`)
      .join("\n");
    xml = xml.replace(/<application\b/, `${permBlock}\n\n    <application`);
  }

  if (!xml.includes('android:supportsRtl="true"')) {
    xml = xml.replace(/<application\b/, `<application android:supportsRtl="true"`);
  }
  if (!xml.includes('android:usesCleartextTraffic="true"')) {
    xml = xml.replace(/<application\b/, `<application android:usesCleartextTraffic="true"`);
  }

  if (!xml.includes("com.google.firebase.messaging.default_notification_icon")) {
    const fcmMeta = `
        <meta-data
            android:name="com.google.firebase.messaging.default_notification_icon"
            android:resource="@drawable/ic_stat_saad" />
        <meta-data
            android:name="com.google.firebase.messaging.default_notification_color"
            android:resource="@color/saad_crimson" />
`;
    xml = xml.replace("</application>", `${fcmMeta}    </application>`);
  }

  if (!xml.includes("<!-- SAAD_CUSTOM_INTENT_FILTERS -->")) {
    const intentFilters = `
            <!-- SAAD_CUSTOM_INTENT_FILTERS -->
            <!-- Android App Links: safaqatkitabiya.com (الكتب، الكتّاب، البودكاست، الحلقات) -->
            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="safaqatkitabiya.com" />
                <data android:scheme="https" android:host="www.safaqatkitabiya.com" />
                <data android:scheme="http" android:host="safaqatkitabiya.com" />
                <data android:scheme="http" android:host="www.safaqatkitabiya.com" />
            </intent-filter>

            <!-- Custom Deep Link Scheme: saad:// -->
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="saad" />
            </intent-filter>

            <!-- فتح ملفات PDF / EPUB / TXT مباشرة من الواتساب ومدير الملفات -->
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="content" />
                <data android:scheme="file" />
                <data android:mimeType="application/pdf" />
                <data android:mimeType="application/epub+zip" />
                <data android:mimeType="text/plain" />
            </intent-filter>

            <!-- استقبال ملفات PDF / EPUB / TXT عبر زر «مشاركة» -->
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="application/pdf" />
                <data android:mimeType="application/epub+zip" />
                <data android:mimeType="text/plain" />
            </intent-filter>
`;
    xml = xml.replace("</activity>", `${intentFilters}        </activity>`);
  }

  fs.writeFileSync(manifestPath, xml, "utf8");
  console.log("[SAAD Android] Patched AndroidManifest.xml with permissions, App Links & file intents.");
}

/* ============================================================================
 * 5. ضبط build.gradle بالمكتبات الأصلية، رقم الإصدار، وإعداد التوقيع الدائم
 * ========================================================================== */
function patchGradleFiles() {
  const rootGradlePath = path.join(ANDROID_DIR, "build.gradle");
  if (fs.existsSync(rootGradlePath)) {
    let rootGradle = fs.readFileSync(rootGradlePath, "utf8");
    if (!rootGradle.includes("com.google.gms:google-services")) {
      rootGradle = rootGradle.replace(
        /dependencies\s*\{/,
        `dependencies {\n        classpath 'com.google.gms:google-services:4.4.2'`
      );
      fs.writeFileSync(rootGradlePath, rootGradle, "utf8");
    }
  }

  const appGradlePath = path.join(APP_DIR, "build.gradle");
  if (!fs.existsSync(appGradlePath)) {
    throw new Error(`app/build.gradle not found at ${appGradlePath}`);
  }

  let gradle = fs.readFileSync(appGradlePath, "utf8");

  const envVersionCode = process.env.SAAD_VERSION_CODE;
  const envVersionName = process.env.SAAD_VERSION_NAME;
  if (envVersionCode && /^\d+$/.test(envVersionCode)) {
    gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${envVersionCode}`);
  }
  if (envVersionName) {
    gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${envVersionName}"`);
  }

  const extraDeps = [
    `implementation "androidx.biometric:biometric:1.1.0"`,
    `implementation "com.google.firebase:firebase-messaging:24.0.3"`
  ];

  for (const dep of extraDeps) {
    if (!gradle.includes(dep)) {
      gradle = gradle.replace(/dependencies\s*\{/, `dependencies {\n    ${dep}`);
    }
  }

  if (!gradle.includes("signingConfigs {")) {
    const signingBlock = `
    signingConfigs {
        release {
            def ksPath = System.getenv("SAAD_KEYSTORE_PATH")
            if (ksPath != null && !ksPath.trim().isEmpty()) {
                storeFile file(ksPath)
                storePassword System.getenv("SAAD_KEYSTORE_PASSWORD")
                keyAlias System.getenv("SAAD_KEY_ALIAS")
                keyPassword System.getenv("SAAD_KEY_PASSWORD")
            }
        }
    }
`;
    gradle = gradle.replace(/buildTypes\s*\{/, `${signingBlock}\n    buildTypes {`);
  }

  if (!gradle.includes("signingConfig signingConfigs.release")) {
    gradle = gradle.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{)/,
      `$1\n            if (System.getenv("SAAD_KEYSTORE_PATH")) {\n                signingConfig signingConfigs.release\n            }`
    );
  }

  fs.writeFileSync(appGradlePath, gradle, "utf8");
  console.log("[SAAD Android] Patched build.gradle with native dependencies and release signing.");
}

function main() {
  if (!fs.existsSync(ANDROID_DIR)) {
    throw new Error("android/ directory does not exist. Run 'npx cap add android' first.");
  }

  writeSaadNativePlugin();
  writeMainActivity();
  writeAndroidResources();
  patchAndroidManifest();
  patchGradleFiles();

  console.log("[SAAD Android] Native Android project configuration completed.");
}

main();
