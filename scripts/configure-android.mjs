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
 * 1. توليد خدمة مشغّل الوسائط الأصلية SaadMediaService.java
 *    (MediaSessionCompat + MediaStyle + إشعار وشاشة القفل + السماعات والبلوتوث)
 * ========================================================================== */
function writeSaadMediaService() {
  ensureDir(JAVA_PKG_DIR);

  const serviceCode = `package com.safaqatkitabiya.saad;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class SaadMediaService extends Service {

    public static final String ACTION_UPDATE_META = "com.safaqatkitabiya.saad.media.UPDATE_META";
    public static final String ACTION_UPDATE_STATE = "com.safaqatkitabiya.saad.media.UPDATE_STATE";
    public static final String ACTION_CMD_TOGGLE = "com.safaqatkitabiya.saad.media.CMD_TOGGLE";
    public static final String ACTION_CMD_REWIND = "com.safaqatkitabiya.saad.media.CMD_REWIND";
    public static final String ACTION_CMD_FORWARD = "com.safaqatkitabiya.saad.media.CMD_FORWARD";
    public static final String ACTION_CMD_STOP = "com.safaqatkitabiya.saad.media.CMD_STOP";

    private static final String CUSTOM_ACTION_REWIND = "saad_custom_rewind";
    private static final String CUSTOM_ACTION_FORWARD = "saad_custom_forward";
    private static final String CUSTOM_ACTION_STOP = "saad_custom_stop";

    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_ARTIST = "artist";
    public static final String EXTRA_ALBUM = "album";
    public static final String EXTRA_ARTWORK_URL = "artworkUrl";
    public static final String EXTRA_DURATION_MS = "durationMs";
    public static final String EXTRA_POSITION_MS = "positionMs";
    public static final String EXTRA_IS_PLAYING = "isPlaying";
    public static final String EXTRA_PLAYBACK_RATE = "playbackRate";

    private static final String CHANNEL_ID = "saad_media_playback_channel";
    private static final int NOTIFICATION_ID = 4109;
    private static final int MAX_ARTWORK_BYTES = 4 * 1024 * 1024;

    private static volatile boolean running = false;

    private MediaSessionCompat mediaSession;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService artworkExecutor = Executors.newSingleThreadExecutor();

    private String currentTitle = "بودكاست منصة ص";
    private String currentArtist = "منصة ص";
    private String currentAlbum = "بودكاست منصة ص";
    private String currentArtworkUrl = "";
    private String loadedArtworkUrl = "";
    private Bitmap currentArtworkBitmap = null;
    private long currentDurationMs = 0L;
    private long currentPositionMs = 0L;
    private boolean currentIsPlaying = false;
    private float currentPlaybackRate = 1.0f;
    private boolean isInForeground = false;
    private boolean noisyReceiverRegistered = false;

    private final BroadcastReceiver becomingNoisyReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction()) && currentIsPlaying) {
                SaadNativePlugin.emitMediaControlAction("pause", -1L, 0);
            }
        }
    };

    public static boolean isRunning() {
        return running;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        createNotificationChannel();
        initMediaSession();
        registerNoisyReceiver();
    }

    private void registerNoisyReceiver() {
        if (noisyReceiverRegistered) return;
        try {
            IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
            ContextCompat.registerReceiver(
                this,
                becomingNoisyReceiver,
                filter,
                ContextCompat.RECEIVER_NOT_EXPORTED
            );
            noisyReceiverRegistered = true;
        } catch (Exception ignored) {
        }
    }

    private void initMediaSession() {
        mediaSession = new MediaSessionCompat(this, "SAAD_PODCAST_MEDIA_SESSION");
        mediaSession.setFlags(
            MediaSessionCompat.FLAG_HANDLES_MEDIA_BUTTONS
                | MediaSessionCompat.FLAG_HANDLES_TRANSPORT_CONTROLS
        );

        mediaSession.setCallback(new MediaSessionCompat.Callback() {
            @Override
            public void onPlay() {
                SaadNativePlugin.emitMediaControlAction("play", -1L, 0);
            }

            @Override
            public void onPause() {
                SaadNativePlugin.emitMediaControlAction("pause", -1L, 0);
            }

            @Override
            public void onRewind() {
                SaadNativePlugin.emitMediaControlAction("rewind", -1L, 0);
            }

            @Override
            public void onFastForward() {
                SaadNativePlugin.emitMediaControlAction("forward", -1L, 0);
            }

            @Override
            public void onSkipToPrevious() {
                SaadNativePlugin.emitMediaControlAction("rewind", -1L, 0);
            }

            @Override
            public void onSkipToNext() {
                SaadNativePlugin.emitMediaControlAction("forward", -1L, 0);
            }

            @Override
            public void onSeekTo(long pos) {
                currentPositionMs = Math.max(0L, pos);
                updatePlaybackStateCompat();
                SaadNativePlugin.emitMediaControlAction("seekto", currentPositionMs, 0);
            }

            @Override
            public void onStop() {
                SaadNativePlugin.emitMediaControlAction("stop", -1L, 0);
                shutdownService();
            }

            @Override
            public void onCustomAction(String action, Bundle extras) {
                if (CUSTOM_ACTION_REWIND.equals(action)) {
                    SaadNativePlugin.emitMediaControlAction("rewind", -1L, 0);
                } else if (CUSTOM_ACTION_FORWARD.equals(action)) {
                    SaadNativePlugin.emitMediaControlAction("forward", -1L, 0);
                } else if (CUSTOM_ACTION_STOP.equals(action)) {
                    SaadNativePlugin.emitMediaControlAction("stop", -1L, 0);
                    shutdownService();
                }
            }
        });

        mediaSession.setActive(true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || intent.getAction() == null) {
            return START_NOT_STICKY;
        }

        String action = intent.getAction();

        if (ACTION_CMD_STOP.equals(action)) {
            boolean fromSystemButton = intent.getBooleanExtra("fromNotification", false);
            if (fromSystemButton) {
                SaadNativePlugin.emitMediaControlAction("stop", -1L, 0);
            }
            shutdownService();
            return START_NOT_STICKY;
        }

        if (ACTION_CMD_TOGGLE.equals(action)) {
            SaadNativePlugin.emitMediaControlAction("toggle", -1L, 0);
            return START_NOT_STICKY;
        }

        if (ACTION_CMD_REWIND.equals(action)) {
            SaadNativePlugin.emitMediaControlAction("rewind", -1L, 0);
            return START_NOT_STICKY;
        }

        if (ACTION_CMD_FORWARD.equals(action)) {
            SaadNativePlugin.emitMediaControlAction("forward", -1L, 0);
            return START_NOT_STICKY;
        }

        if (ACTION_UPDATE_META.equals(action)) {
            String title = intent.getStringExtra(EXTRA_TITLE);
            String artist = intent.getStringExtra(EXTRA_ARTIST);
            String album = intent.getStringExtra(EXTRA_ALBUM);
            String artworkUrl = intent.getStringExtra(EXTRA_ARTWORK_URL);

            if (title != null && !title.trim().isEmpty()) currentTitle = title.trim();
            if (artist != null && !artist.trim().isEmpty()) currentArtist = artist.trim();
            if (album != null && !album.trim().isEmpty()) currentAlbum = album.trim();

            currentDurationMs = Math.max(0L, intent.getLongExtra(EXTRA_DURATION_MS, currentDurationMs));
            currentPositionMs = Math.max(0L, intent.getLongExtra(EXTRA_POSITION_MS, currentPositionMs));
            currentIsPlaying = intent.getBooleanExtra(EXTRA_IS_PLAYING, currentIsPlaying);
            float rate = intent.getFloatExtra(EXTRA_PLAYBACK_RATE, currentPlaybackRate);
            if (rate > 0f) currentPlaybackRate = rate;

            String nextArtwork = artworkUrl != null ? artworkUrl.trim() : "";
            if (!nextArtwork.equals(currentArtworkUrl)) {
                currentArtworkUrl = nextArtwork;
                if (nextArtwork.isEmpty()) {
                    loadedArtworkUrl = "";
                    currentArtworkBitmap = null;
                } else if (!nextArtwork.equals(loadedArtworkUrl)) {
                    currentArtworkBitmap = null;
                    fetchArtworkAsync(nextArtwork);
                }
            }

            updateMediaMetadataCompat();
            updatePlaybackStateCompat();
            publishNotification();
            return START_NOT_STICKY;
        }

        if (ACTION_UPDATE_STATE.equals(action)) {
            long dur = intent.getLongExtra(EXTRA_DURATION_MS, -1L);
            if (dur >= 0L) currentDurationMs = dur;
            currentPositionMs = Math.max(0L, intent.getLongExtra(EXTRA_POSITION_MS, currentPositionMs));
            currentIsPlaying = intent.getBooleanExtra(EXTRA_IS_PLAYING, currentIsPlaying);
            float rate = intent.getFloatExtra(EXTRA_PLAYBACK_RATE, currentPlaybackRate);
            if (rate > 0f) currentPlaybackRate = rate;

            updateMediaMetadataCompat();
            updatePlaybackStateCompat();
            publishNotification();
            return START_NOT_STICKY;
        }

        return START_NOT_STICKY;
    }

    private void updateMediaMetadataCompat() {
        if (mediaSession == null) return;
        MediaMetadataCompat.Builder meta = new MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, currentTitle)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, currentArtist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, currentAlbum)
            .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, currentDurationMs);

        if (currentArtworkBitmap != null && !currentArtworkBitmap.isRecycled()) {
            meta.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, currentArtworkBitmap);
            meta.putBitmap(MediaMetadataCompat.METADATA_KEY_DISPLAY_ICON, currentArtworkBitmap);
        }

        mediaSession.setMetadata(meta.build());
    }

    private void updatePlaybackStateCompat() {
        if (mediaSession == null) return;

        long actions = PlaybackStateCompat.ACTION_PLAY
            | PlaybackStateCompat.ACTION_PAUSE
            | PlaybackStateCompat.ACTION_PLAY_PAUSE
            | PlaybackStateCompat.ACTION_SEEK_TO
            | PlaybackStateCompat.ACTION_REWIND
            | PlaybackStateCompat.ACTION_FAST_FORWARD
            | PlaybackStateCompat.ACTION_STOP;

        int state = currentIsPlaying
            ? PlaybackStateCompat.STATE_PLAYING
            : PlaybackStateCompat.STATE_PAUSED;

        float speed = currentIsPlaying ? currentPlaybackRate : 0f;

        PlaybackStateCompat.Builder stateBuilder = new PlaybackStateCompat.Builder()
            .setActions(actions)
            .setState(state, currentPositionMs, speed, SystemClock.elapsedRealtime())
            .addCustomAction(
                new PlaybackStateCompat.CustomAction.Builder(
                    CUSTOM_ACTION_REWIND,
                    "ترجيع",
                    R.drawable.ic_media_rew_saad
                ).build()
            )
            .addCustomAction(
                new PlaybackStateCompat.CustomAction.Builder(
                    CUSTOM_ACTION_FORWARD,
                    "تقديم",
                    R.drawable.ic_media_fwd_saad
                ).build()
            )
            .addCustomAction(
                new PlaybackStateCompat.CustomAction.Builder(
                    CUSTOM_ACTION_STOP,
                    "إغلاق",
                    R.drawable.ic_media_close_saad
                ).build()
            );

        mediaSession.setPlaybackState(stateBuilder.build());
    }

    private void publishNotification() {
        Notification notification = buildNotification();
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);

        if (currentIsPlaying || !isInForeground) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                    );
                } else {
                    startForeground(NOTIFICATION_ID, notification);
                }
                isInForeground = true;
            } catch (Exception e) {
                if (nm != null) {
                    nm.notify(NOTIFICATION_ID, notification);
                }
            }
        } else if (nm != null) {
            nm.notify(NOTIFICATION_ID, notification);
        }

        if (!currentIsPlaying && isInForeground) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    stopForeground(STOP_FOREGROUND_DETACH);
                } else {
                    stopForeground(false);
                }
                isInForeground = false;
                if (nm != null) {
                    nm.notify(NOTIFICATION_ID, notification);
                }
            } catch (Exception ignored) {
            }
        }
    }

    private Notification buildNotification() {
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

        Intent openIntent = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (openIntent == null) {
            openIntent = new Intent(this, MainActivity.class);
        }
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPendingIntent = PendingIntent.getActivity(this, 100, openIntent, piFlags);

        PendingIntent rewindPi = buildServiceActionIntent(ACTION_CMD_REWIND, 101, false, piFlags);
        PendingIntent togglePi = buildServiceActionIntent(ACTION_CMD_TOGGLE, 102, false, piFlags);
        PendingIntent forwardPi = buildServiceActionIntent(ACTION_CMD_FORWARD, 103, false, piFlags);
        PendingIntent stopPi = buildServiceActionIntent(ACTION_CMD_STOP, 104, true, piFlags);

        int toggleIcon = currentIsPlaying ? R.drawable.ic_media_pause_saad : R.drawable.ic_media_play_saad;
        String toggleLabel = currentIsPlaying ? "إيقاف مؤقت" : "تشغيل";

        androidx.media.app.NotificationCompat.MediaStyle mediaStyle =
            new androidx.media.app.NotificationCompat.MediaStyle()
                .setMediaSession(mediaSession.getSessionToken())
                .setShowActionsInCompactView(0, 1, 2)
                .setShowCancelButton(true)
                .setCancelButtonIntent(stopPi);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_saad)
            .setContentTitle(currentTitle)
            .setContentText(currentArtist)
            .setSubText("SAAD")
            .setColor(ContextCompat.getColor(this, R.color.saad_crimson))
            .setColorized(true)
            .setContentIntent(contentPendingIntent)
            .setDeleteIntent(stopPi)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setOngoing(currentIsPlaying)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .addAction(R.drawable.ic_media_rew_saad, "ترجيع", rewindPi)
            .addAction(toggleIcon, toggleLabel, togglePi)
            .addAction(R.drawable.ic_media_fwd_saad, "تقديم", forwardPi)
            .addAction(R.drawable.ic_media_close_saad, "إغلاق", stopPi)
            .setStyle(mediaStyle);

        if (currentArtworkBitmap != null && !currentArtworkBitmap.isRecycled()) {
            builder.setLargeIcon(currentArtworkBitmap);
        }

        return builder.build();
    }

    private PendingIntent buildServiceActionIntent(String action, int reqCode, boolean fromNotif, int flags) {
        Intent i = new Intent(this, SaadMediaService.class);
        i.setAction(action);
        if (fromNotif) {
            i.putExtra("fromNotification", true);
        }
        return PendingIntent.getService(this, reqCode, i, flags);
    }

    private void fetchArtworkAsync(final String urlStr) {
        artworkExecutor.execute(() -> {
            Bitmap bmp = downloadBitmap(urlStr);
            if (bmp == null) return;
            mainHandler.post(() -> {
                if (!running || !urlStr.equals(currentArtworkUrl)) {
                    bmp.recycle();
                    return;
                }
                loadedArtworkUrl = urlStr;
                currentArtworkBitmap = bmp;
                updateMediaMetadataCompat();
                publishNotification();
            });
        });
    }

    private Bitmap downloadBitmap(String urlStr) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(8000);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent", "SAAD-Android/1.0");
            if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) return null;

            try (InputStream is = conn.getInputStream()) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int read;
                int total = 0;
                while ((read = is.read(buf)) != -1) {
                    total += read;
                    if (total > MAX_ARTWORK_BYTES) return null;
                    baos.write(buf, 0, read);
                }
                byte[] data = baos.toByteArray();

                BitmapFactory.Options bounds = new BitmapFactory.Options();
                bounds.inJustDecodeBounds = true;
                BitmapFactory.decodeByteArray(data, 0, data.length, bounds);

                int sample = 1;
                int maxDim = Math.max(bounds.outWidth, bounds.outHeight);
                while (maxDim / sample > 512) {
                    sample *= 2;
                }

                BitmapFactory.Options opts = new BitmapFactory.Options();
                opts.inSampleSize = sample;
                opts.inPreferredConfig = Bitmap.Config.RGB_565;
                return BitmapFactory.decodeByteArray(data, 0, data.length, opts);
            }
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "مشغّل بودكاست SAAD",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("أدوات التحكم بالبودكاست في شريط الإشعارات وشاشة القفل");
            channel.setShowBadge(false);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);

            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }
    }

    private void shutdownService() {
        currentIsPlaying = false;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (Exception ignored) {
        }
        isInForeground = false;

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.cancel(NOTIFICATION_ID);
        }
        stopSelf();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        super.onTaskRemoved(rootIntent);
        if (!currentIsPlaying) {
            shutdownService();
        }
    }

    @Override
    public void onDestroy() {
        running = false;
        if (noisyReceiverRegistered) {
            try {
                unregisterReceiver(becomingNoisyReceiver);
            } catch (Exception ignored) {
            }
            noisyReceiverRegistered = false;
        }
        if (mediaSession != null) {
            try {
                mediaSession.setActive(false);
                mediaSession.release();
            } catch (Exception ignored) {
            }
            mediaSession = null;
        }
        artworkExecutor.shutdownNow();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
`;

  fs.writeFileSync(path.join(JAVA_PKG_DIR, "SaadMediaService.java"), serviceCode, "utf8");
  console.log("[SAAD Android] Generated SaadMediaService.java.");
}

/* ============================================================================
 * 2. توليد إضافة أندرويد الأصلية SaadNativePlugin.java
 *    (FLAG_SECURE + KEEP_SCREEN_ON + BiometricPrompt + FCM + ملفات + مشغّل الوسائط)
 * ========================================================================== */
function writeSaadNativePlugin() {
  ensureDir(JAVA_PKG_DIR);

  const javaCode = `package com.safaqatkitabiya.saad;

import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import android.view.WindowManager;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.messaging.FirebaseMessaging;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.Executor;

@CapacitorPlugin(name = "SaadNative")
public class SaadNativePlugin extends Plugin {

    private static final int MAX_IMPORT_BYTES = 65 * 1024 * 1024; // 65 MB
    public static final String SAAD_CHANNEL_ID = "saad";
    private static volatile String pendingRoute = null;
    private static volatile SaadNativePlugin activeInstance = null;
    private static volatile JSObject pendingFilePayload = null;

    @Override
    public void load() {
        super.load();
        activeInstance = this;
        try {
            ensureSaadChannel(getContext());
            // اشتراك دائم في موضوعي FCM الرسميين
            FirebaseMessaging.getInstance().subscribeToTopic("saad_all");
            FirebaseMessaging.getInstance().subscribeToTopic("new_books");
        } catch (Exception ignored) {
        }
    }

    public static void ensureSaadChannel(Context ctx) {
        if (ctx == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(SAAD_CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
            SAAD_CHANNEL_ID, "SAAD", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("SAAD");
        channel.enableVibration(true);
        nm.createNotificationChannel(channel);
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
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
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
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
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

    @PluginMethod
    public void subscribeToTopics(PluginCall call) {
        try {
            JSArray topics = call.getArray("topics");
            JSObject ret = new JSObject();
            JSArray done = new JSArray();
            if (topics != null) {
                for (int i = 0; i < topics.length(); i++) {
                    String t = topics.getString(i);
                    if (t != null && !t.trim().isEmpty()) {
                        FirebaseMessaging.getInstance().subscribeToTopic(t.trim());
                        done.put(t.trim());
                    }
                }
            }
            ret.put("subscribed", true);
            ret.put("topics", done);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("FCM topics subscription failed: " + e.getMessage());
        }
    }

    /* ------------------------------------------------------------------------
     * 4ب. إصدار التطبيق الفعلي من النظام (versionName + versionCode)
     * ---------------------------------------------------------------------- */
    @PluginMethod
    public void getAppVersion(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? pi.getLongVersionCode() : pi.versionCode;
            JSObject ret = new JSObject();
            ret.put("versionName", pi.versionName != null ? pi.versionName : "");
            ret.put("versionCode", code);
            ret.put("packageName", ctx.getPackageName());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("getAppVersion failed: " + e.getMessage());
        }
    }

    /* ------------------------------------------------------------------------
     * 4ج. إشعار Foreground على قناة SAAD، بصورة كبيرة إن أمكن
     * ---------------------------------------------------------------------- */
    @PluginMethod
    public void showForegroundNotification(PluginCall call) {
        final Context ctx = getContext();
        if (ctx == null) { call.reject("Context unavailable"); return; }
        final String title = call.getString("title", "SAAD");
        final String body = call.getString("body", "");
        final String route = call.getString("route", "");
        final String imageUrl = call.getString("imageUrl", "");
        ensureSaadChannel(ctx);
        new Thread(() -> {
            Bitmap bitmap = null;
            if (imageUrl != null && imageUrl.startsWith("https://")) {
                try {
                    HttpURLConnection conn = (HttpURLConnection) new URL(imageUrl).openConnection();
                    conn.setConnectTimeout(8000);
                    conn.setReadTimeout(12000);
                    try (InputStream is = conn.getInputStream()) {
                        ByteArrayOutputStream baos = new ByteArrayOutputStream();
                        byte[] buf = new byte[16384];
                        int read, total = 0;
                        while ((read = is.read(buf)) != -1 && total < 4 * 1024 * 1024) {
                            baos.write(buf, 0, read);
                            total += read;
                        }
                        byte[] bytes = baos.toByteArray();
                        bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                    }
                } catch (Exception ignored) {
                    bitmap = null;
                }
            }
            try {
                Intent intent = new Intent(ctx, MainActivity.class);
                intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                if (route != null && !route.isEmpty()) intent.putExtra("saad_route", route);
                PendingIntent pending = PendingIntent.getActivity(
                    ctx, (int) (System.currentTimeMillis() % 100000), intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, SAAD_CHANNEL_ID)
                    .setSmallIcon(R.drawable.ic_stat_saad)
                    .setContentTitle(title != null && !title.isEmpty() ? title : "SAAD")
                    .setContentText(body != null ? body : "")
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(body != null ? body : ""))
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setAutoCancel(true)
                    .setContentIntent(pending);
                if (bitmap != null) {
                    builder.setLargeIcon(bitmap)
                        .setStyle(new NotificationCompat.BigPictureStyle()
                            .bigPicture(bitmap)
                            .bigLargeIcon((Bitmap) null)
                            .setSummaryText(body != null ? body : ""));
                }
                NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.notify((int) (System.currentTimeMillis() % 2147483000), builder.build());
                }
                JSObject ret = new JSObject();
                ret.put("shown", true);
                ret.put("withImage", bitmap != null);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("showForegroundNotification failed: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void consumePendingRoute(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("route", pendingRoute != null ? pendingRoute : "");
        pendingRoute = null;
        call.resolve(ret);
    }

    /* ------------------------------------------------------------------------
     * 4د. التحديث المضمّن: تنزيل APK (HTTPS) + تحقق + تثبيت عبر FileProvider
     * ---------------------------------------------------------------------- */
    private File updateApkFile(Context ctx) {
        File dir = new File(ctx.getCacheDir(), "updates");
        if (!dir.exists()) dir.mkdirs();
        return new File(dir, "saad-update.apk");
    }

    private long currentVersionCode(Context ctx) {
        try {
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? pi.getLongVersionCode() : pi.versionCode;
        } catch (Exception e) {
            return 0L;
        }
    }

    private String validateApk(Context ctx, File file) {
        PackageInfo archive = ctx.getPackageManager()
            .getPackageArchiveInfo(file.getAbsolutePath(), 0);
        if (archive == null) return "الملف المنزّل ليس APK صالحاً";
        if (!ctx.getPackageName().equals(archive.packageName)) {
            return "حزمة التحديث لا تطابق SAAD";
        }
        long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            ? archive.getLongVersionCode() : archive.versionCode;
        if (code <= currentVersionCode(ctx)) return "إصدار التحديث ليس أحدث من الحالي";
        return null;
    }

    private void installApkFile(PluginCall call, Context ctx, File file) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    && !ctx.getPackageManager().canRequestPackageInstalls()) {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName()));
                settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(settings);
                JSObject ret = new JSObject();
                ret.put("downloaded", true);
                ret.put("installPermissionRequired", true);
                ret.put("installStarted", false);
                call.resolve(ret);
                return;
            }
            Uri uri = FileProvider.getUriForFile(
                ctx, ctx.getPackageName() + ".fileprovider", file);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("downloaded", true);
            ret.put("installPermissionRequired", false);
            ret.put("installStarted", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("install failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void installDownloadedApk(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) { call.reject("Context unavailable"); return; }
        File file = updateApkFile(ctx);
        if (!file.exists() || file.length() == 0) {
            call.reject("لا يوجد تحديث منزّل جاهز");
            return;
        }
        String error = validateApk(ctx, file);
        if (error != null) { call.reject(error); return; }
        installApkFile(call, ctx, file);
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        final Context ctx = getContext();
        if (ctx == null) { call.reject("Context unavailable"); return; }
        final String url = call.getString("url", "");
        if (url == null || !url.startsWith("https://")) {
            call.reject("رابط التحديث يجب أن يكون HTTPS");
            return;
        }
        new Thread(() -> {
            File target = updateApkFile(ctx);
            File part = new File(target.getParentFile(), "saad-update.apk.part");
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(60000);
                conn.setInstanceFollowRedirects(true);
                int status = conn.getResponseCode();
                if (status < 200 || status >= 300) {
                    call.reject("فشل تنزيل التحديث (HTTP " + status + ")");
                    return;
                }
                long totalBytes = conn.getContentLengthLong();
                long downloaded = 0L;
                int lastPercent = -1;
                try (InputStream is = conn.getInputStream();
                     FileOutputStream fos = new FileOutputStream(part)) {
                    byte[] buf = new byte[65536];
                    int read;
                    while ((read = is.read(buf)) != -1) {
                        fos.write(buf, 0, read);
                        downloaded += read;
                        int percent = totalBytes > 0
                            ? (int) Math.min(100, downloaded * 100 / totalBytes) : -1;
                        if (percent != lastPercent) {
                            lastPercent = percent;
                            JSObject prog = new JSObject();
                            prog.put("percent", percent);
                            prog.put("downloadedBytes", downloaded);
                            prog.put("totalBytes", totalBytes);
                            Activity act = getActivity();
                            if (act != null) {
                                act.runOnUiThread(() -> notifyListeners("apkDownloadProgress", prog, false));
                            } else {
                                notifyListeners("apkDownloadProgress", prog, false);
                            }
                        }
                    }
                }
                if (target.exists()) target.delete();
                if (!part.renameTo(target)) {
                    call.reject("تعذر حفظ ملف التحديث");
                    return;
                }
                String error = validateApk(ctx, target);
                if (error != null) {
                    target.delete();
                    call.reject(error);
                    return;
                }
                Activity act = getActivity();
                if (act != null) {
                    act.runOnUiThread(() -> installApkFile(call, ctx, target));
                } else {
                    installApkFile(call, ctx, target);
                }
            } catch (Exception e) {
                try { part.delete(); } catch (Exception ignored) {}
                call.reject("فشل تنزيل التحديث: " + e.getMessage());
            }
        }).start();
    }

    /* ------------------------------------------------------------------------
     * 5. مشغّل الوسائط الأصلي (SaadMediaService) لإشعارات أندرويد وشاشة القفل
     * ---------------------------------------------------------------------- */
    @PluginMethod
    public void updateMediaNotification(PluginCall call) {
        try {
            Context ctx = getContext();
            if (ctx == null) {
                call.reject("Context unavailable");
                return;
            }

            boolean isPlaying = Boolean.TRUE.equals(call.getBoolean("isPlaying", false));
            Double durObj = call.getDouble("durationMs", 0.0);
            long durationMs = durObj != null ? Math.max(0L, Math.round(durObj)) : 0L;
            Double posObj = call.getDouble("positionMs", 0.0);
            long positionMs = posObj != null ? Math.max(0L, Math.round(posObj)) : 0L;
            Double rateObj = call.getDouble("playbackRate", 1.0);
            float playbackRate = (rateObj != null && rateObj > 0.0) ? rateObj.floatValue() : 1.0f;

            Intent intent = new Intent(ctx, SaadMediaService.class);
            intent.setAction(SaadMediaService.ACTION_UPDATE_META);
            intent.putExtra(SaadMediaService.EXTRA_TITLE, call.getString("title", "بودكاست منصة ص"));
            intent.putExtra(SaadMediaService.EXTRA_ARTIST, call.getString("artist", "منصة ص"));
            intent.putExtra(SaadMediaService.EXTRA_ALBUM, call.getString("album", "بودكاست منصة ص"));
            intent.putExtra(SaadMediaService.EXTRA_ARTWORK_URL, call.getString("artworkUrl", ""));
            intent.putExtra(SaadMediaService.EXTRA_DURATION_MS, durationMs);
            intent.putExtra(SaadMediaService.EXTRA_POSITION_MS, positionMs);
            intent.putExtra(SaadMediaService.EXTRA_IS_PLAYING, isPlaying);
            intent.putExtra(SaadMediaService.EXTRA_PLAYBACK_RATE, playbackRate);

            if (SaadMediaService.isRunning()) {
                ctx.startService(intent);
            } else {
                ContextCompat.startForegroundService(ctx, intent);
            }
            call.resolve();
        } catch (Exception e) {
            call.resolve();
        }
    }

    @PluginMethod
    public void updateMediaPlaybackState(PluginCall call) {
        try {
            Context ctx = getContext();
            if (ctx == null) {
                call.resolve();
                return;
            }

            boolean isPlaying = Boolean.TRUE.equals(call.getBoolean("isPlaying", false));
            if (!isPlaying && !SaadMediaService.isRunning()) {
                call.resolve();
                return;
            }

            Double durObj = call.getDouble("durationMs", -1.0);
            long durationMs = (durObj != null && durObj >= 0.0) ? Math.round(durObj) : -1L;
            Double posObj = call.getDouble("positionMs", 0.0);
            long positionMs = posObj != null ? Math.max(0L, Math.round(posObj)) : 0L;
            Double rateObj = call.getDouble("playbackRate", 1.0);
            float playbackRate = (rateObj != null && rateObj > 0.0) ? rateObj.floatValue() : 1.0f;

            Intent intent = new Intent(ctx, SaadMediaService.class);
            intent.setAction(SaadMediaService.ACTION_UPDATE_STATE);
            intent.putExtra(SaadMediaService.EXTRA_DURATION_MS, durationMs);
            intent.putExtra(SaadMediaService.EXTRA_POSITION_MS, positionMs);
            intent.putExtra(SaadMediaService.EXTRA_IS_PLAYING, isPlaying);
            intent.putExtra(SaadMediaService.EXTRA_PLAYBACK_RATE, playbackRate);

            if (SaadMediaService.isRunning()) {
                ctx.startService(intent);
            } else if (isPlaying) {
                ContextCompat.startForegroundService(ctx, intent);
            }
            call.resolve();
        } catch (Exception e) {
            call.resolve();
        }
    }

    @PluginMethod
    public void stopMediaNotification(PluginCall call) {
        try {
            Context ctx = getContext();
            if (ctx != null && SaadMediaService.isRunning()) {
                Intent intent = new Intent(ctx, SaadMediaService.class);
                intent.setAction(SaadMediaService.ACTION_CMD_STOP);
                ctx.startService(intent);
            }
        } catch (Exception ignored) {
        }
        call.resolve();
    }

    public static void emitMediaControlAction(String action, long positionMs, int seekOffsetSec) {
        SaadNativePlugin inst = activeInstance;
        if (inst == null || action == null) return;

        JSObject payload = new JSObject();
        payload.put("action", action);
        if (positionMs >= 0L) {
            payload.put("positionMs", positionMs);
        }
        if (seekOffsetSec > 0) {
            payload.put("seekOffsetSec", seekOffsetSec);
        }

        Activity act = inst.getActivity();
        if (act != null) {
            act.runOnUiThread(() -> inst.notifyListeners("mediaControlAction", payload, false));
        } else {
            inst.notifyListeners("mediaControlAction", payload, false);
        }
    }

    /* ------------------------------------------------------------------------
     * 6. استقبال ملفات PDF / EPUB / TXT من الهاتف والواتساب (فتح بواسطة SAAD)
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

        String route = intent.getStringExtra("saad_route");
        if (route != null && !route.trim().isEmpty()) {
            SaadNativePlugin inst = activeInstance;
            if (!isColdStart && inst != null) {
                JSObject payload = new JSObject();
                payload.put("route", route.trim());
                activity.runOnUiThread(() -> inst.notifyListeners("notificationRoute", payload, true));
            } else {
                pendingRoute = route.trim();
            }
        }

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
 * 3. تحديث MainActivity.java مع حارس تشخيص أعطال الإقلاع
 * ========================================================================== */
function writeMainActivity() {
  ensureDir(JAVA_PKG_DIR);

  const mainActivityCode = `package com.safaqatkitabiya.saad;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Bundle;
import android.util.Log;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import com.getcapacitor.BridgeActivity;

import java.io.PrintWriter;
import java.io.StringWriter;

public class MainActivity extends BridgeActivity {

    private static final String CRASH_PREFS = "saad_crash_diag";
    private static final String KEY_LAST_CRASH = "last_crash_trace";
    private static boolean crashHandlerInstalled = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        installCrashRecorder();

        SharedPreferences prefs = getSharedPreferences(CRASH_PREFS, MODE_PRIVATE);
        String previousCrash = prefs.getString(KEY_LAST_CRASH, null);
        if (previousCrash != null && !previousCrash.trim().isEmpty()) {
            prefs.edit().remove(KEY_LAST_CRASH).apply();
            try {
                super.onCreate(savedInstanceState);
            } catch (Throwable ignored) {
            }
            showCrashDiagnostics(previousCrash);
            return;
        }

        try {
            registerPlugin(SaadNativePlugin.class);
            super.onCreate(savedInstanceState);
            SaadNativePlugin.handleIntentFromActivity(this, getIntent(), true);
        } catch (Throwable t) {
            String trace = stackTraceToString(t);
            Log.e("SAAD_CRASH", trace);
            showCrashDiagnostics(trace);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        SaadNativePlugin.handleIntentFromActivity(this, intent, false);
    }

    private void installCrashRecorder() {
        if (crashHandlerInstalled) return;
        crashHandlerInstalled = true;

        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        final Context appCtx = getApplicationContext();
        Thread.setDefaultUncaughtExceptionHandler((thread, throwable) -> {
            try {
                String trace = "Thread: " + thread.getName() + "\\n" + stackTraceToString(throwable);
                appCtx.getSharedPreferences(CRASH_PREFS, MODE_PRIVATE)
                    .edit()
                    .putString(KEY_LAST_CRASH, trace)
                    .commit();
            } catch (Throwable ignored) {
            }
            if (prev != null) {
                prev.uncaughtException(thread, throwable);
            }
        });
    }

    private void showCrashDiagnostics(String trace) {
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.parseColor("#FFFDFB"));

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (18 * getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad * 2, pad, pad * 2);

        TextView title = new TextView(this);
        title.setText("تقرير تشخيص إقلاع SAAD");
        title.setTextSize(18f);
        title.setTextColor(Color.parseColor("#9B1C1C"));
        box.addView(title);

        Button copyBtn = new Button(this);
        copyBtn.setText("نسخ التقرير");
        copyBtn.setOnClickListener(v -> {
            ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            if (cm != null) {
                cm.setPrimaryClip(ClipData.newPlainText("SAAD Crash", trace));
                Toast.makeText(this, "تم نسخ التقرير", Toast.LENGTH_SHORT).show();
            }
        });
        box.addView(copyBtn);

        TextView body = new TextView(this);
        body.setText(trace);
        body.setTextSize(12f);
        body.setTextColor(Color.parseColor("#1F1918"));
        body.setTextIsSelectable(true);
        box.addView(body);

        scroll.addView(box);
        setContentView(scroll);
    }

    private static String stackTraceToString(Throwable t) {
        StringWriter sw = new StringWriter();
        t.printStackTrace(new PrintWriter(sw));
        String full = sw.toString();
        return full.length() > 6000 ? full.substring(0, 6000) : full;
    }
}
`;

  fs.writeFileSync(path.join(JAVA_PKG_DIR, "MainActivity.java"), mainActivityCode, "utf8");
  console.log("[SAAD Android] Updated MainActivity.java with crash diagnostics guard.");
}

/* ============================================================================
 * 4. فحص google-services.json وحماية الإقلاع إن كان عميل الويب OAuth ناقصاً
 * ========================================================================== */
function inspectGoogleServicesAndGuardConfig() {
  const gsPath = path.join(APP_DIR, "google-services.json");
  const capAssetsCfgPath = path.join(MAIN_DIR, "assets", "capacitor.config.json");

  if (!fs.existsSync(gsPath)) {
    console.warn("[SAAD Android] google-services.json not found yet.");
    return;
  }

  let hasWebClient = false;
  let matchedPackage = false;

  try {
    const gs = JSON.parse(fs.readFileSync(gsPath, "utf8"));
    const clients = Array.isArray(gs.client) ? gs.client : [];
    const targetClient = clients.find(
      (c) => c?.client_info?.android_client_info?.package_name === "com.safaqatkitabiya.saad"
    );

    if (targetClient) {
      matchedPackage = true;
      const oauthList = Array.isArray(targetClient.oauth_client) ? targetClient.oauth_client : [];
      const otherOauth = Array.isArray(
        targetClient?.services?.appinvite_service?.other_platform_oauth_client
      )
        ? targetClient.services.appinvite_service.other_platform_oauth_client
        : [];
      hasWebClient = [...oauthList, ...otherOauth].some((o) => Number(o?.client_type) === 3 && o?.client_id);
    }
  } catch (err) {
    console.warn("[SAAD Android] Failed to inspect google-services.json:", err.message);
  }

  console.log(
    `[SAAD Android] google-services.json check -> packageMatched=${matchedPackage}, hasWebClientId=${hasWebClient}`
  );

  if (!hasWebClient && fs.existsSync(capAssetsCfgPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(capAssetsCfgPath, "utf8"));
      if (cfg?.plugins?.FirebaseAuthentication) {
        cfg.plugins.FirebaseAuthentication.providers = [];
        fs.writeFileSync(capAssetsCfgPath, JSON.stringify(cfg, null, 2), "utf8");
        console.warn(
          "[SAAD Android] default_web_client_id missing in google-services.json — disabled eager Google provider to prevent startup crash."
        );
      }
    } catch (_) {}
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    const note = hasWebClient
      ? "- **فحص Google OAuth (`default_web_client_id`):** موجود وسليم داخل `google-services.json`."
      : "- **تنبيه Google OAuth:** ملف `google-services.json` لا يحتوي على `default_web_client_id` (`client_type: 3`)؛ تم تعطيل التهيئة التلقائية لتسجيل دخول جوجل لمنع إغلاق التطبيق عند الإقلاع (تأكد من تفعيل مزوّد Google في Firebase Authentication ثم أعد تحميل `google-services.json`).";
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${note}\n`, "utf8");
  }
}

/* ============================================================================
 * 5. ضبط الألوان وأيقونات الإشعارات وأزرار مشغّل الوسائط وشاشة الإقلاع
 * ========================================================================== */
function writeAndroidResources() {
  const valuesDir = path.join(RES_DIR, "values");
  const drawableDir = path.join(RES_DIR, "drawable");
  ensureDir(valuesDir);
  ensureDir(drawableDir);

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

  const vectorDrawables = {
    "ic_stat_saad.xml": `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M4,5.5C4,4.12 5.12,3 6.5,3H19.5C20.33,3 21,3.67 21,4.5V18.5C21,19.33 20.33,20 19.5,20H6.5C5.12,20 4,18.88 4,17.5V5.5ZM6.5,5C6.22,5 6,5.22 6,5.5V16.2C6.45,16.07 6.96,16 7.5,16H19V5H6.5ZM7.5,18C6.67,18 6,18.22 6,18.5C6,18.78 6.22,19 6.5,19H19V18H7.5ZM9,8H16V9.8H9V8ZM9,11.2H14.5V13H9V11.2Z" />
</vector>
`,
    "ic_media_play_saad.xml": `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M8,5.14V19.14L19,12.14L8,5.14Z" />
</vector>
`,
    "ic_media_pause_saad.xml": `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M6,5H10V19H6V5ZM14,5H18V19H14V5Z" />
</vector>
`,
    "ic_media_rew_saad.xml": `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M11.99,5V1L7,6L11.99,11V7C15.31,7 18,9.69 18,13C18,16.31 15.31,19 11.99,19C8.68,19 6,16.31 6,13H4C4,17.42 7.58,21 11.99,21C16.41,21 20,17.42 20,13C20,8.58 16.41,5 11.99,5Z" />
</vector>
`,
    "ic_media_fwd_saad.xml": `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M12.01,5V1L17,6L12.01,11V7C8.69,7 6,9.69 6,13C6,16.31 8.69,19 12.01,19C15.32,19 18,16.31 18,13H20C20,17.42 16.42,21 12.01,21C7.59,21 4,17.42 4,13C4,8.58 7.59,5 12.01,5Z" />
</vector>
`,
    "ic_media_close_saad.xml": `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M19,6.41L17.59,5L12,10.59L6.41,5L5,6.41L10.59,12L5,17.59L6.41,19L12,13.41L17.59,19L19,17.59L13.41,12L19,6.41Z" />
</vector>
`
  };

  for (const [filename, content] of Object.entries(vectorDrawables)) {
    fs.writeFileSync(path.join(drawableDir, filename), content, "utf8");
  }

  // اسم التطبيق الظاهر في المشغّل والمتجر: SAAD دائماً
  const stringsPath = path.join(valuesDir, "strings.xml");
  if (!fs.existsSync(stringsPath)) {
    fs.writeFileSync(stringsPath, `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n</resources>\n`, "utf8");
  }
  {
    let strings = fs.readFileSync(stringsPath, "utf8");
    const appDisplayName = "SAAD";
    for (const key of ["app_name", "title_activity_main"]) {
      const re = new RegExp(`(<string name="${key}">)[^<]*(</string>)`);
      if (re.test(strings)) {
        strings = strings.replace(re, `$1${appDisplayName}$2`);
      } else {
        strings = strings.replace("</resources>", `    <string name="${key}">${appDisplayName}</string>\n</resources>`);
      }
    }
    fs.writeFileSync(stringsPath, strings, "utf8");
  }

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

  const xmlDir = path.join(RES_DIR, "xml");
  ensureDir(xmlDir);
  fs.writeFileSync(path.join(xmlDir, "file_paths.xml"), `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <cache-path name="saad_updates" path="updates/" />
</paths>
`, "utf8");

  console.log("[SAAD Android] Configured colors.xml, styles.xml, file_paths.xml, and notification/media vector icons.");
}

/* ============================================================================
 * 6. تحديث AndroidManifest.xml بالصلاحيات وخدمة الوسائط والروابط العميقة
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
    "android.permission.REQUEST_INSTALL_PACKAGES",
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

  // اسم العرض SAAD على وسم application نفسه
  xml = xml.replace(/<application\b[^>]*>/, (tag) =>
    /android:label="[^"]*"/.test(tag)
      ? tag.replace(/android:label="[^"]*"/, 'android:label="SAAD"')
      : tag.replace("<application", '<application android:label="SAAD"')
  );

  if (!xml.includes('android:supportsRtl="true"')) {
    xml = xml.replace(/<application\b/, `<application android:supportsRtl="true"`);
  }
  // أمان: لا حركة مرور غير مشفرة إطلاقاً (كل الاتصالات HTTPS).
  xml = xml.replace(/\s*android:usesCleartextTraffic="(?:true|false)"/g, "");
  xml = xml.replace(/<application\b/, `<application android:usesCleartextTraffic="false"`);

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

  if (!xml.includes("com.google.firebase.messaging.default_notification_channel_id")) {
    xml = xml.replace("</application>", `
        <meta-data
            android:name="com.google.firebase.messaging.default_notification_channel_id"
            android:value="saad" />
    </application>`);
  }

  if (!xml.includes("androidx.core.content.FileProvider")) {
    xml = xml.replace("</application>", `
        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="com.safaqatkitabiya.saad.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/file_paths" />
        </provider>
    </application>`);
  }

  if (!xml.includes("com.safaqatkitabiya.saad.SaadMediaService")) {
    const mediaServiceXml = `
        <service
            android:name="com.safaqatkitabiya.saad.SaadMediaService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="mediaPlayback" />
`;
    xml = xml.replace("</application>", `${mediaServiceXml}    </application>`);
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
                <data android:scheme="https" android:host="app.safaqatkitabiya.com" />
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
  console.log("[SAAD Android] Patched AndroidManifest.xml with SaadMediaService, permissions & App Links.");
}

/* ============================================================================
 * 7. ضبط variables.gradle وbuild.gradle (minSdk>=24، compile/targetSdk 36 + androidx.media + Firebase BoM)
 * ========================================================================== */
function patchGradleFiles() {
  const varsGradlePath = path.join(ANDROID_DIR, "variables.gradle");
  if (fs.existsSync(varsGradlePath)) {
    let varsGradle = fs.readFileSync(varsGradlePath, "utf8");
    varsGradle = varsGradle.replace(/minSdkVersion\s*=\s*(\d+)/, (_, v) => {
      const num = Number(v);
      return `minSdkVersion = ${Number.isFinite(num) && num >= 24 ? num : 24}`;
    });
    // Google Play: targetSdk 36 إلزامي للتطبيقات الجديدة (Capacitor 8).
    for (const key of ["compileSdkVersion", "targetSdkVersion"]) {
      const re = new RegExp(`${key}\\s*=\\s*\\d+`);
      if (re.test(varsGradle)) {
        varsGradle = varsGradle.replace(re, `${key} = 36`);
      } else {
        varsGradle = varsGradle.replace(/ext\s*\{/, `ext {\n    ${key} = 36`);
      }
    }
    fs.writeFileSync(varsGradlePath, varsGradle, "utf8");
  }

  const rootGradlePath = path.join(ANDROID_DIR, "build.gradle");
  if (fs.existsSync(rootGradlePath)) {
    let rootGradle = fs.readFileSync(rootGradlePath, "utf8");
    if (!rootGradle.includes("com.google.gms:google-services")) {
      rootGradle = rootGradle.replace(
        /dependencies\s*\{/,
        `dependencies {\n        classpath 'com.google.gms:google-services:4.4.4'`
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
    gradle = gradle.replace(/versionCode(\s*=?\s*)\d+/, `versionCode$1${envVersionCode}`);
  }
  if (envVersionName) {
    gradle = gradle.replace(/versionName(\s*=?\s*)"[^"]*"/, `versionName$1"${envVersionName}"`);
  }

  const extraDeps = [
    `implementation "androidx.biometric:biometric:1.1.0"`,
    `implementation "androidx.media:media:1.7.0"`,
    `implementation platform("com.google.firebase:firebase-bom:34.11.0")`,
    `implementation "com.google.firebase:firebase-messaging"`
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
  console.log("[SAAD Android] Patched variables.gradle (minSdk>=24, compile/targetSdk 36) & build.gradle (+androidx.media).");
}

function main() {
  if (!fs.existsSync(ANDROID_DIR)) {
    throw new Error("android/ directory does not exist. Run 'npx cap add android' first.");
  }

  writeSaadMediaService();
  writeSaadNativePlugin();
  writeMainActivity();
  inspectGoogleServicesAndGuardConfig();
  writeAndroidResources();
  patchAndroidManifest();
  patchGradleFiles();

  console.log("[SAAD Android] Native Android project configuration completed.");
}

main();
