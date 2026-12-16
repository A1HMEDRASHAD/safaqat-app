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


// أيقونة SAAD الطبيعية الرسمية بكل كثافات أندرويد (تُكتب بعد توليد capacitor-assets)
function writeSaadLauncherIcons() {
  const icons = {"mdpi": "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", "hdpi": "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", "xhdpi": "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", "xxhdpi": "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", "xxxhdpi": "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", "fg": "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"};
  const res = path.join(ANDROID_DIR, "app", "src", "main", "res");
  for (const [density, b64] of Object.entries(icons)) {
    if (density === "fg") continue;
    const dir = path.join(res, `mipmap-${density}`);
    fs.mkdirSync(dir, { recursive: true });
    const buf = Buffer.from(b64, "base64");
    fs.writeFileSync(path.join(dir, "ic_launcher.png"), buf);
    fs.writeFileSync(path.join(dir, "ic_launcher_round.png"), buf);
    fs.writeFileSync(path.join(dir, "ic_launcher_foreground.png"), Buffer.from(icons.fg, "base64"));
  }
  const values = path.join(res, "values");
  fs.mkdirSync(values, { recursive: true });
  fs.writeFileSync(path.join(values, "ic_launcher_background.xml"),
    '<?xml version="1.0" encoding="utf-8"?>\n<resources><color name="ic_launcher_background">#FAF7F5</color></resources>\n', "utf8");
  console.log("[SAAD Android] Natural SAAD launcher icons written for all densities.");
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
  writeSaadLauncherIcons();

  console.log("[SAAD Android] Native Android project configuration completed.");
}

main();
