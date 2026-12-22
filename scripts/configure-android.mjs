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
import android.content.Context;
import android.app.Service;
import android.content.BroadcastReceiver;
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
import androidx.core.content.ContextCompat;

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

    private String currentTitle = "بودكاست SAAD";
    private String currentArtist = "SAAD";
    private String currentAlbum = "بودكاست SAAD";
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
        if (urlStr == null || !urlStr.startsWith("https://")) return null;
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
        if (currentArtworkBitmap != null) {
            try { currentArtworkBitmap.recycle(); } catch (Exception ignored) {}
            currentArtworkBitmap = null;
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

/* Task 7: Media3 podcast engine. ExoPlayer inside a real
   MediaSessionService owns the sound on Android (background, lock screen,
   Bluetooth, audio focus, becoming-noisy). The old SaadMediaService /
   WebView <audio> path remains only as the web-preview fallback and is
   never started beside this service (zero double-audio). */
function writeSaadMediaSessionService() {
  const mediaDir = path.join(JAVA_PKG_DIR, "media");
  ensureDir(mediaDir);
  const code = `package com.safaqatkitabiya.saad.media;

import android.app.PendingIntent;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

import androidx.annotation.Nullable;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.session.CommandButton;
import androidx.media3.session.DefaultMediaNotificationProvider;
import androidx.media3.common.MediaItem;
import androidx.media3.session.LibraryResult;
import androidx.media3.session.MediaLibraryService;
import androidx.media3.session.MediaSession;
import androidx.media3.session.SessionCommand;
import androidx.media3.session.SessionResult;

import com.google.common.collect.ImmutableList;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import com.safaqatkitabiya.saad.MainActivity;
import com.safaqatkitabiya.saad.R;

import org.json.JSONArray;
import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.Map;

public class SaadMediaSessionService extends MediaLibraryService {
    /* The app carries its own full media player: every system surface
       (Samsung media widget/panel, lock screen, notification, Bluetooth,
       Android Auto) must see ALL podcast controls even with a single
       episode loaded. ExoPlayer alone hides next/previous for a
       one-item timeline, so next = +15s and previous = -15s, the
       podcast convention, and all commands are always advertised. */
    static final class PodcastControlsPlayer extends ForwardingPlayer {
        PodcastControlsPlayer(Player player) { super(player); }
        @Override public Commands getAvailableCommands() {
            return new Commands.Builder().addAll(super.getAvailableCommands())
                .add(Player.COMMAND_PLAY_PAUSE)
                .add(Player.COMMAND_SEEK_BACK)
                .add(Player.COMMAND_SEEK_FORWARD)
                .add(Player.COMMAND_SEEK_TO_PREVIOUS)
                .add(Player.COMMAND_SEEK_TO_NEXT)
                .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
                .add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
                .add(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
                .add(Player.COMMAND_SET_SPEED_AND_PITCH)
                .build();
        }
        @Override public boolean isCommandAvailable(int command) {
            return getAvailableCommands().contains(command);
        }
        @Override public boolean hasNextMediaItem() { return true; }
        @Override public boolean hasPreviousMediaItem() { return true; }
        @Override public void seekToNext() { seekForward(); }
        @Override public void seekToNextMediaItem() { seekForward(); }
        @Override public void seekToPrevious() { seekBack(); }
        @Override public void seekToPreviousMediaItem() { seekBack(); }
    }
    public static final String CHANNEL_ID = "saad_podcast_playback";
    private static final String CMD_REWIND = "saad_rewind_15";
    private static final String CMD_FORWARD = "saad_forward_15";
    private MediaLibrarySession mediaSession;
    private ExoPlayer player;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private static volatile long sleepDeadlineMs = 0L;
    private static volatile boolean sleepAtEnd = false;
    private Runnable sleepRunnable;
    private final ExecutorService statsExecutor = Executors.newSingleThreadExecutor();
    private long lastWidgetBroadcastMs = 0L;
    private final Runnable listeningTick = new Runnable() {
        @Override public void run() {
            if (player != null && player.isPlaying()) {
                final boolean broadcast = (System.currentTimeMillis() - lastWidgetBroadcastMs) >= 60000L;
                if (broadcast) lastWidgetBroadcastMs = System.currentTimeMillis();
                statsExecutor.execute(() -> com.safaqatkitabiya.saad.widgets.SaadWidgetDataStore
                    .addListeningSeconds(SaadMediaSessionService.this, 15L, broadcast));
                handler.postDelayed(this, 15000L);
            }
        }
    };

    public static long sleepRemainingMs() {
        return sleepDeadlineMs > 0 ? Math.max(0L, sleepDeadlineMs - System.currentTimeMillis()) : 0L;
    }
    public static boolean sleepAtEndOfEpisode() { return sleepAtEnd; }

    public void setSleepTimer(long minutes, boolean endOfEpisode) {
        handler.post(() -> {
            if (sleepRunnable != null) handler.removeCallbacks(sleepRunnable);
            sleepRunnable = null;
            sleepAtEnd = endOfEpisode;
            sleepDeadlineMs = 0L;
            if (player != null) player.setVolume(1f);
            if (minutes <= 0) return;
            sleepDeadlineMs = System.currentTimeMillis() + minutes * 60_000L;
            sleepRunnable = new Runnable() {
                @Override public void run() {
                    long remaining = sleepRemainingMs();
                    if (remaining > 1500L) {
                        handler.postDelayed(this, Math.min(1000L, remaining - 1500L));
                    } else if (remaining > 0) {
                        if (player != null) player.setVolume(Math.max(0.05f, remaining / 1500f));
                        handler.postDelayed(this, 150L);
                    } else {
                        sleepDeadlineMs = 0L;
                        if (player != null) { player.pause(); player.setVolume(1f); }
                    }
                }
            };
            handler.postDelayed(sleepRunnable, Math.min(1000L, minutes * 60_000L));
        });
    }
    private static volatile SaadMediaSessionService instance;
    /* Ahmed 2026-12-22: logout must silence the podcast immediately.
       Pause/stop/clear on the main thread, drop the foreground
       notification and stop the service itself. */
    public static void stopPlaybackAndSelf() {
        SaadMediaSessionService svc = instance;
        sleepDeadlineMs = 0L; sleepAtEnd = false;
        if (svc == null) return;
        svc.handler.post(() -> {
            try {
                if (svc.sleepRunnable != null) svc.handler.removeCallbacks(svc.sleepRunnable);
                svc.sleepRunnable = null;
                svc.handler.removeCallbacks(svc.listeningTick);
                if (svc.player != null) {
                    svc.player.pause();
                    svc.player.stop();
                    svc.player.clearMediaItems();
                }
            } catch (Exception ignored) {}
            try { svc.stopForeground(true); } catch (Exception ignored) {}
            try { svc.stopSelf(); } catch (Exception ignored) {}
        });
    }
    public static void applySleepTimer(long minutes, boolean endOfEpisode) {
        SaadMediaSessionService svc = instance;
        if (svc != null) svc.setSleepTimer(minutes, endOfEpisode);
        else { sleepAtEnd = endOfEpisode; sleepDeadlineMs = minutes > 0 ? System.currentTimeMillis() + minutes * 60_000L : 0L; }
    }

    /* Task 8/9: Auto catalog helpers (podcast only; cloud books never enter).
       Downloaded episodes carry localFilePath and play offline in the car. */
    private static final String AUTO_PREFS = "saad_auto_catalog";
    public static void saveAutoCatalog(android.content.Context ctx, String json) {
        try { ctx.getSharedPreferences(AUTO_PREFS, android.content.Context.MODE_PRIVATE)
            .edit().putString("episodes", json == null ? "[]" : json).apply(); } catch (Exception ignored) {}
    }
    public static void mergeAutoEpisode(android.content.Context ctx, JSONObject ep) {
        try {
            JSONArray cur = loadAutoCatalog(ctx);
            JSONArray out = new JSONArray();
            out.put(ep);
            for (int i = 0; i < cur.length() && out.length() < 60; i++) {
                JSONObject o = cur.optJSONObject(i);
                if (o != null && !ep.optString("id").equals(o.optString("id"))) out.put(o);
            }
            saveAutoCatalog(ctx, out.toString());
        } catch (Exception ignored) {}
    }
    public static JSONArray loadAutoCatalog(android.content.Context ctx) {
        try {
            String raw = ctx.getSharedPreferences(AUTO_PREFS, android.content.Context.MODE_PRIVATE)
                .getString("episodes", "[]");
            return new JSONArray(raw == null ? "[]" : raw);
        } catch (Exception e) { return new JSONArray(); }
    }
    private MediaItem autoFolder(String id, int titleRes) {
        return new MediaItem.Builder().setMediaId(id)
            .setMediaMetadata(new MediaMetadata.Builder()
                .setTitle(getString(titleRes)).setIsBrowsable(true).setIsPlayable(false)
                .setMediaType(MediaMetadata.MEDIA_TYPE_FOLDER_PODCASTS).build())
            .build();
    }
    private MediaItem autoEpisode(JSONObject o, boolean withUri) {
        String cover = o.optString("coverUrl", "");
        MediaMetadata meta = new MediaMetadata.Builder()
            .setTitle(o.optString("title", ""))
            .setArtist(o.optString("showTitle", ""))
            .setAlbumTitle(o.optString("showTitle", ""))
            .setArtworkUri(cover.isEmpty() ? null : Uri.parse(cover))
            .setIsBrowsable(false).setIsPlayable(true)
            .setMediaType(MediaMetadata.MEDIA_TYPE_PODCAST_EPISODE).build();
        MediaItem.Builder b = new MediaItem.Builder()
            .setMediaId("ep:" + o.optString("id", "")).setMediaMetadata(meta);
        String local = o.optString("localFilePath", "");
        String url = o.optString("audioUrl", "");
        if (withUri && !local.isEmpty()) b.setUri(Uri.fromFile(new java.io.File(local)));
        else if (withUri && !url.isEmpty()) b.setUri(Uri.parse(url));
        return b.build();
    }
    private java.util.List<MediaItem> autoChildren(String parentId) {
        java.util.List<MediaItem> out = new ArrayList<>();
        JSONArray eps = loadAutoCatalog(this);
        if ("saad_root".equals(parentId)) {
            boolean anyContinue = false; boolean anyDownloaded = false;
            for (int i = 0; i < eps.length(); i++) {
                JSONObject o = eps.optJSONObject(i);
                if (o == null) continue;
                if (o.optLong("positionMs", 0) > 5000) anyContinue = true;
                if (!o.optString("localFilePath", "").isEmpty()) anyDownloaded = true;
            }
            if (anyContinue) out.add(autoFolder("saad_continue", R.string.saad_auto_continue));
            if (anyDownloaded) out.add(autoFolder("saad_downloaded", R.string.saad_auto_downloaded));
            out.add(autoFolder("saad_latest", R.string.saad_auto_latest));
            out.add(autoFolder("saad_shows", R.string.saad_auto_shows));
            return out;
        }
        if ("saad_shows".equals(parentId)) {
            Map<String, JSONObject> shows = new LinkedHashMap<>();
            for (int i = 0; i < eps.length(); i++) {
                JSONObject o = eps.optJSONObject(i);
                if (o == null) continue;
                String show = o.optString("showTitle", "");
                if (!show.isEmpty() && !shows.containsKey(show)) shows.put(show, o);
            }
            for (Map.Entry<String, JSONObject> e : shows.entrySet()) {
                String cover = e.getValue().optString("coverUrl", "");
                out.add(new MediaItem.Builder().setMediaId("show:" + e.getKey())
                    .setMediaMetadata(new MediaMetadata.Builder().setTitle(e.getKey())
                        .setArtworkUri(cover.isEmpty() ? null : Uri.parse(cover))
                        .setIsBrowsable(true).setIsPlayable(false)
                        .setMediaType(MediaMetadata.MEDIA_TYPE_FOLDER_PODCASTS).build())
                    .build());
            }
            return out;
        }
        for (int i = 0; i < eps.length(); i++) {
            JSONObject o = eps.optJSONObject(i);
            if (o == null) continue;
            boolean downloaded = !o.optString("localFilePath", "").isEmpty();
            if (o.optString("audioUrl", "").isEmpty() && !downloaded) continue;
            if ("saad_continue".equals(parentId) && o.optLong("positionMs", 0) <= 5000) continue;
            if ("saad_downloaded".equals(parentId) && !downloaded) continue;
            if (parentId.startsWith("show:")
                    && !parentId.substring(5).equals(o.optString("showTitle", ""))) continue;
            out.add(autoEpisode(o, false));
        }
        return out;
    }
    private JSONObject autoFind(String mediaId) {
        String id = mediaId != null && mediaId.startsWith("ep:") ? mediaId.substring(3) : mediaId;
        JSONArray eps = loadAutoCatalog(this);
        for (int i = 0; i < eps.length(); i++) {
            JSONObject o = eps.optJSONObject(i);
            if (o != null && id != null && id.equals(o.optString("id", ""))) return o;
        }
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_SPEECH)
            .build();
        // بدء سريع (~0.8s) + تحميل استباقي قوي حتى 4 دقائق للأمام
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(120_000, 240_000, 800, 1_500)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build();
        player = new ExoPlayer.Builder(this)
            .setLoadControl(loadControl)
            .setAudioAttributes(attrs, true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .setSeekBackIncrementMs(15_000L)
            .setSeekForwardIncrementMs(15_000L)
            .build();
        player.addListener(new Player.Listener() {
            @Override public void onIsPlayingChanged(boolean isPlaying) {
                // Task 10: native listening counter (locked screen / Auto too)
                handler.removeCallbacks(listeningTick);
                if (isPlaying) handler.postDelayed(listeningTick, 15000L);
                else com.safaqatkitabiya.saad.widgets.SaadWidgetDataStore.updateAll(
                    SaadMediaSessionService.this);
            }
            @Override public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_ENDED && sleepAtEnd) {
                    sleepAtEnd = false;
                    player.pause();
                }
            }
        });
        Intent open = new Intent(this, MainActivity.class);
        open.setAction(Intent.ACTION_VIEW);
        open.setData(Uri.parse("saad://continue-podcast"));
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent sessionActivity = PendingIntent.getActivity(
            this, 7107, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        mediaSession = new MediaLibrarySession.Builder(this, new PodcastControlsPlayer(player), new MediaLibrarySession.Callback() {
                @Override
                public ListenableFuture<LibraryResult<MediaItem>> onGetLibraryRoot(
                        MediaLibrarySession session, MediaSession.ControllerInfo browser,
                        @Nullable LibraryParams params) {
                    MediaItem root = new MediaItem.Builder().setMediaId("saad_root")
                        .setMediaMetadata(new MediaMetadata.Builder()
                            .setTitle(getString(R.string.saad_auto_root))
                            .setIsBrowsable(true).setIsPlayable(false)
                            .setMediaType(MediaMetadata.MEDIA_TYPE_FOLDER_PODCASTS).build())
                        .build();
                    return Futures.immediateFuture(LibraryResult.ofItem(root, params));
                }
                @Override
                public ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> onGetChildren(
                        MediaLibrarySession session, MediaSession.ControllerInfo browser,
                        String parentId, int page, int pageSize, @Nullable LibraryParams params) {
                    return Futures.immediateFuture(
                        LibraryResult.ofItemList(ImmutableList.copyOf(autoChildren(parentId)), params));
                }
                @Override
                public ListenableFuture<LibraryResult<MediaItem>> onGetItem(
                        MediaLibrarySession session, MediaSession.ControllerInfo browser, String mediaId) {
                    JSONObject o = autoFind(mediaId);
                    if (o == null) return Futures.immediateFuture(
                        LibraryResult.ofError(LibraryResult.RESULT_ERROR_BAD_VALUE));
                    return Futures.immediateFuture(LibraryResult.ofItem(autoEpisode(o, false), null));
                }
                @Override
                public ListenableFuture<List<MediaItem>> onAddMediaItems(
                        MediaSession session, MediaSession.ControllerInfo controller, List<MediaItem> items) {
                    List<MediaItem> resolved = new ArrayList<>();
                    for (MediaItem item : items) {
                        JSONObject o = autoFind(item.mediaId);
                        resolved.add(o != null ? autoEpisode(o, true) : item);
                    }
                    return Futures.immediateFuture(resolved);
                }
                @Override
                public ListenableFuture<MediaSession.MediaItemsWithStartPosition> onPlaybackResumption(
                        MediaSession session, MediaSession.ControllerInfo controller) {
                    JSONArray eps = loadAutoCatalog(SaadMediaSessionService.this);
                    for (int i = 0; i < eps.length(); i++) {
                        JSONObject o = eps.optJSONObject(i);
                        if (o != null && o.optLong("positionMs", 0) > 5000
                                && !o.optString("audioUrl", "").isEmpty()) {
                            return Futures.immediateFuture(new MediaSession.MediaItemsWithStartPosition(
                                ImmutableList.of(autoEpisode(o, true)), 0, o.optLong("positionMs", 0)));
                        }
                    }
                    return Futures.immediateFuture(new MediaSession.MediaItemsWithStartPosition(
                        ImmutableList.of(), 0, 0L));
                }
                @Override
                public ListenableFuture<SessionResult> onCustomCommand(
                        MediaSession session, MediaSession.ControllerInfo controller,
                        SessionCommand command, Bundle args) {
                    if (CMD_REWIND.equals(command.customAction)) player.seekBack();
                    else if (CMD_FORWARD.equals(command.customAction)) player.seekForward();
                    return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_SUCCESS));
                }
            })
            .setSessionActivity(sessionActivity)
            .build();
        List<CommandButton> layout = ImmutableList.of(
            new CommandButton.Builder()
                .setDisplayName(getString(R.string.saad_podcast_rewind_15))
                .setIconResId(R.drawable.ic_media_rewind_15)
                .setSessionCommand(new SessionCommand(CMD_REWIND, Bundle.EMPTY))
                .build(),
            new CommandButton.Builder()
                .setDisplayName(getString(R.string.saad_podcast_forward_15))
                .setIconResId(R.drawable.ic_media_forward_15)
                .setSessionCommand(new SessionCommand(CMD_FORWARD, Bundle.EMPTY))
                .build());
        mediaSession.setCustomLayout(layout);
        DefaultMediaNotificationProvider provider =
            new DefaultMediaNotificationProvider.Builder(this)
                .setChannelId(CHANNEL_ID)
                .setChannelName(R.string.saad_podcast_channel)
                .build();
        provider.setSmallIcon(R.drawable.ic_stat_saad_podcast);
        setMediaNotificationProvider(provider);
    }

    @Nullable
    @Override
    public MediaLibrarySession onGetSession(MediaSession.ControllerInfo controllerInfo) {
        return mediaSession;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        if (player == null || !player.isPlaying()) stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        if (sleepRunnable != null) handler.removeCallbacks(sleepRunnable);
        handler.removeCallbacks(listeningTick);
        statsExecutor.shutdown();
        if (mediaSession != null) { mediaSession.release(); mediaSession = null; }
        if (player != null) { player.release(); player = null; }
        instance = null;
        super.onDestroy();
    }
}
`;
  fs.writeFileSync(path.join(mediaDir, "SaadMediaSessionService.java"), code, "utf8");
  console.log("[SAAD Android] Generated media/SaadMediaSessionService.java (Media3).");
}


/* Task 8: Google Cast (podcast only), fully guarded for devices without
   Google Play Services (Huawei): every entry point checks availability
   and try/catch, so the app/podcast/Android Auto work 100% and the Cast
   button simply stays hidden. */
function writeSaadCast() {
  const mediaDir = path.join(JAVA_PKG_DIR, "media");
  ensureDir(mediaDir);
  const options = `package com.safaqatkitabiya.saad.media;

import android.content.Context;

import com.google.android.gms.cast.CastMediaControlIntent;
import com.google.android.gms.cast.framework.CastOptions;
import com.google.android.gms.cast.framework.OptionsProvider;
import com.google.android.gms.cast.framework.SessionProvider;

import java.util.List;

public class SaadCastOptionsProvider implements OptionsProvider {
    @Override
    public CastOptions getCastOptions(Context context) {
        return new CastOptions.Builder()
            .setReceiverApplicationId(CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID)
            .build();
    }
    @Override
    public List<SessionProvider> getAdditionalSessionProviders(Context context) { return null; }
}
`;
  fs.writeFileSync(path.join(mediaDir, "SaadCastOptionsProvider.java"), options, "utf8");
  const code = `package com.safaqatkitabiya.saad.media;

import android.app.Activity;
import android.content.Context;
import android.net.Uri;

import androidx.mediarouter.media.MediaRouteSelector;
import androidx.mediarouter.media.MediaRouter;

import com.google.android.gms.cast.CastMediaControlIntent;
import com.google.android.gms.cast.MediaInfo;
import com.google.android.gms.cast.MediaLoadRequestData;
import com.google.android.gms.cast.MediaMetadata;
import com.google.android.gms.cast.framework.CastButtonFactory;
import com.google.android.gms.cast.framework.CastContext;
import com.google.android.gms.cast.framework.CastSession;
import com.google.android.gms.cast.framework.SessionManager;
import com.google.android.gms.cast.framework.SessionManagerListener;
import com.google.android.gms.cast.framework.media.RemoteMediaClient;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.common.images.WebImage;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.List;

public final class SaadCast {
    public interface Listener { void onCastChanged(boolean connected, String deviceName); }
    private static Listener listener;
    private static boolean listenerAdded = false;
    private SaadCast() {}

    public static boolean available(Context ctx) {
        try {
            return GoogleApiAvailability.getInstance()
                .isGooglePlayServicesAvailable(ctx) == ConnectionResult.SUCCESS;
        } catch (Throwable t) { return false; }
    }
    private static CastContext context(Context ctx) {
        if (!available(ctx)) return null;
        try { return CastContext.getSharedInstance(ctx); } catch (Throwable t) { return null; }
    }
    public static void setListener(Context ctx, Listener l) {
        listener = l;
        CastContext cc = context(ctx);
        if (cc == null || listenerAdded) return;
        try {
            cc.getSessionManager().addSessionManagerListener(new SessionManagerListener<CastSession>() {
                @Override public void onSessionStarted(CastSession s, String id) { notifyChanged(true, deviceName(s)); }
                @Override public void onSessionResumed(CastSession s, boolean was) { notifyChanged(true, deviceName(s)); }
                @Override public void onSessionEnded(CastSession s, int err) { notifyChanged(false, ""); }
                @Override public void onSessionStarting(CastSession s) {}
                @Override public void onSessionStartFailed(CastSession s, int err) { notifyChanged(false, ""); }
                @Override public void onSessionEnding(CastSession s) {}
                @Override public void onSessionResuming(CastSession s, String id) {}
                @Override public void onSessionResumeFailed(CastSession s, int err) {}
                @Override public void onSessionSuspended(CastSession s, int reason) {}
            }, CastSession.class);
            listenerAdded = true;
        } catch (Throwable ignored) {}
    }
    private static void notifyChanged(boolean connected, String name) {
        Listener l = listener;
        if (l != null) l.onCastChanged(connected, name == null ? "" : name);
    }
    private static String deviceName(CastSession s) {
        try { return s.getCastDevice() != null ? s.getCastDevice().getFriendlyName() : ""; }
        catch (Throwable t) { return ""; }
    }
    private static CastSession session(Context ctx) {
        CastContext cc = context(ctx);
        if (cc == null) return null;
        try { return cc.getSessionManager().getCurrentCastSession(); } catch (Throwable t) { return null; }
    }
    public static boolean connected(Context ctx) {
        CastSession s = session(ctx);
        return s != null && s.isConnected();
    }
    public static String connectedDeviceName(Context ctx) {
        CastSession s = session(ctx);
        return s == null ? "" : deviceName(s);
    }
    private static RemoteMediaClient remote(Context ctx) {
        CastSession s = session(ctx);
        return s == null ? null : s.getRemoteMediaClient();
    }
    public static JSONArray routes(Activity act) {
        JSONArray out = new JSONArray();
        if (act == null || !available(act)) return out;
        try {
            MediaRouter router = MediaRouter.getInstance(act);
            MediaRouteSelector selector = new MediaRouteSelector.Builder()
                .addControlCategory(CastMediaControlIntent.categoryForCast(
                    CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID)).build();
            List<MediaRouter.RouteInfo> list = router.getRoutes();
            for (MediaRouter.RouteInfo r : list) {
                if (r.isDefault() || !r.matchesSelector(selector)) continue;
                JSONObject o = new JSONObject();
                o.put("id", r.getId());
                o.put("name", r.getName());
                o.put("selected", r.isSelected());
                out.put(o);
            }
        } catch (Throwable ignored) {}
        return out;
    }
    public static boolean selectRoute(Activity act, String routeId) {
        if (act == null || !available(act)) return false;
        try {
            MediaRouter router = MediaRouter.getInstance(act);
            for (MediaRouter.RouteInfo r : router.getRoutes()) {
                if (r.getId().equals(routeId)) { router.selectRoute(r); return true; }
            }
        } catch (Throwable ignored) {}
        return false;
    }
    public static void disconnect(Context ctx) {
        CastContext cc = context(ctx);
        if (cc == null) return;
        try { cc.getSessionManager().endCurrentSession(true); } catch (Throwable ignored) {}
    }
    public static boolean load(Context ctx, String title, String show, String url,
                               String cover, long positionMs, boolean autoPlay) {
        RemoteMediaClient rc = remote(ctx);
        if (rc == null || url == null || url.isEmpty() || url.startsWith("file:")) return false;
        try {
            MediaMetadata meta = new MediaMetadata(MediaMetadata.MEDIA_TYPE_MUSIC_TRACK);
            meta.putString(MediaMetadata.KEY_TITLE, title == null ? "" : title);
            meta.putString(MediaMetadata.KEY_ARTIST, show == null ? "" : show);
            meta.putString(MediaMetadata.KEY_ALBUM_TITLE, show == null ? "" : show);
            if (cover != null && !cover.isEmpty()) meta.addImage(new WebImage(Uri.parse(cover)));
            MediaInfo info = new MediaInfo.Builder(url)
                .setStreamType(MediaInfo.STREAM_TYPE_BUFFERED)
                .setContentType("audio/mpeg")
                .setMetadata(meta)
                .build();
            MediaLoadRequestData req = new MediaLoadRequestData.Builder()
                .setMediaInfo(info)
                .setAutoplay(autoPlay)
                .setCurrentTime(Math.max(0L, positionMs))
                .build();
            rc.load(req);
            return true;
        } catch (Throwable t) { return false; }
    }
    public static void play(Context ctx) { try { RemoteMediaClient r = remote(ctx); if (r != null) r.play(); } catch (Throwable ignored) {} }
    public static void pause(Context ctx) { try { RemoteMediaClient r = remote(ctx); if (r != null) r.pause(); } catch (Throwable ignored) {} }
    public static void seekTo(Context ctx, long ms) { try { RemoteMediaClient r = remote(ctx); if (r != null) r.seek(Math.max(0L, ms)); } catch (Throwable ignored) {} }
    public static long positionMs(Context ctx) {
        try { RemoteMediaClient r = remote(ctx); return r == null ? 0L : Math.max(0L, r.getApproximateStreamPosition()); }
        catch (Throwable t) { return 0L; }
    }
    public static long durationMs(Context ctx) {
        try { RemoteMediaClient r = remote(ctx); return r == null ? 0L : Math.max(0L, r.getStreamDuration()); }
        catch (Throwable t) { return 0L; }
    }
    public static boolean isPlaying(Context ctx) {
        try { RemoteMediaClient r = remote(ctx); return r != null && r.isPlaying(); }
        catch (Throwable t) { return false; }
    }
}
`;
  fs.writeFileSync(path.join(mediaDir, "SaadCast.java"), code, "utf8");
  console.log("[SAAD Android] Generated media/SaadCast.java + options provider (guarded, no-GMS safe).");
}

/* ============================================================================
 * Task 9: WorkManager background downloads + notification channels +
 * daily reading reminder (snooze) + native storage manager.
 * No SCHEDULE_EXACT_ALARM anywhere (Google Play policy): WorkManager only.
 * Cloud offline books live ONLY in filesDir/saad_cloud_offline and are
 * never added to file_paths.xml (FileProvider stays local_books/share).
 * Existing in-app resumable encrypted downloads are untouched; this layer
 * adds true background continuation on Android.
 * ========================================================================== */
function writeSaadDownloadsAndReminders() {
  const dlDir = path.join(JAVA_PKG_DIR, "downloads");
  const remDir = path.join(JAVA_PKG_DIR, "reminders");
  ensureDir(dlDir);
  ensureDir(remDir);

  const channels = `package com.safaqatkitabiya.saad.downloads;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.os.Build;

import com.safaqatkitabiya.saad.R;

/* Task 9: organised notification channels. Names come from strings.xml
   (ar/en/tr) and refresh on every app start, so a language change renames
   the channels in Android Settings without recreating them. */
public final class SaadNotificationChannels {
    public static final String GENERAL = "saad_general_updates";
    public static final String PODCAST = "saad_podcast_playback";
    public static final String DOWNLOADS = "saad_downloads";
    public static final String REMINDERS = "saad_reading_reminders";

    private SaadNotificationChannels() {}

    public static void ensure(Context ctx) {
        if (Build.VERSION.SDK_INT < 26 || ctx == null) return;
        try {
            NotificationManager nm =
                (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            NotificationChannel gen = new NotificationChannel(
                GENERAL, ctx.getString(R.string.saad_general_channel),
                NotificationManager.IMPORTANCE_HIGH);
            gen.enableVibration(true);
            nm.createNotificationChannel(gen);
            nm.createNotificationChannel(new NotificationChannel(
                PODCAST, ctx.getString(R.string.saad_podcast_channel),
                NotificationManager.IMPORTANCE_LOW));
            nm.createNotificationChannel(new NotificationChannel(
                DOWNLOADS, ctx.getString(R.string.saad_downloads_channel),
                NotificationManager.IMPORTANCE_LOW));
            NotificationChannel rem = new NotificationChannel(
                REMINDERS, ctx.getString(R.string.saad_reminders_channel),
                NotificationManager.IMPORTANCE_DEFAULT);
            rem.enableVibration(true);
            nm.createNotificationChannel(rem);
        } catch (Exception ignored) {}
    }
}
`;
  fs.writeFileSync(path.join(dlDir, "SaadNotificationChannels.java"), channels, "utf8");

  const store = `package com.safaqatkitabiya.saad.downloads;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.StatFs;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/* Task 9: download index (filesDir/saad_downloads_index.json) + isolated
   offline dirs + storage breakdown/cleanup. Cloud books are isolated in
   saad_cloud_offline (never FileProvider, never Downloads/local_books);
   podcast episodes in saad_podcast_offline and mirrored into the Android
   Auto catalog (localFilePath) so the car plays them offline. */
public final class SaadDownloadStore {
    private SaadDownloadStore() {}

    public static File cloudDir(Context ctx) { return dir(ctx, "saad_cloud_offline"); }
    public static File podcastDir(Context ctx) { return dir(ctx, "saad_podcast_offline"); }
    public static File localBooksDir(Context ctx) { return dir(ctx, "local_books"); }
    private static File dir(Context ctx, String name) {
        File d = new File(ctx.getFilesDir(), name);
        if (!d.exists()) d.mkdirs();
        return d;
    }
    public static String safeId(String id) {
        String s = id == null ? "" : id.replaceAll("[^A-Za-z0-9._-]", "_");
        if (s.isEmpty() || s.contains("..")) s = "item_" + (s.hashCode() & 0x7fffffff);
        return s.length() > 120 ? s.substring(0, 120) : s;
    }
    public static String safeExt(String ext, String type) {
        String e = ext == null ? "" : ext.toLowerCase().replaceAll("[^a-z0-9]", "");
        if (e.isEmpty() || e.length() > 8) e = "podcast_episode".equals(type) ? "mp3" : "pdf";
        return e;
    }
    public static File finalFile(Context ctx, String id, String type, String ext) {
        File d = "podcast_episode".equals(type) ? podcastDir(ctx) : cloudDir(ctx);
        return new File(d, safeId(id) + "." + safeExt(ext, type));
    }

    private static File indexFile(Context ctx) {
        return new File(ctx.getFilesDir(), "saad_downloads_index.json");
    }
    public static synchronized JSONArray loadIndex(Context ctx) {
        try {
            File f = indexFile(ctx);
            if (!f.exists()) return new JSONArray();
            long maxLen = 4_000_000L;
            if (f.length() > maxLen) return new JSONArray();
            try (FileInputStream in = new FileInputStream(f);
                 ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                    if (out.size() > maxLen) return new JSONArray();
                }
                if (out.size() == 0) return new JSONArray();
                return new JSONArray(new String(out.toByteArray(), StandardCharsets.UTF_8));
            }
        } catch (Exception e) { return new JSONArray(); }
    }
    public static synchronized void saveIndex(Context ctx, JSONArray arr) {
        try {
            File tmp = new File(ctx.getFilesDir(), "saad_downloads_index.json.tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(arr.toString().getBytes(StandardCharsets.UTF_8));
            }
            File dest = indexFile(ctx);
            if (!tmp.renameTo(dest)) { dest.delete(); tmp.renameTo(dest); }
        } catch (Exception ignored) {}
    }
    public static synchronized JSONObject find(Context ctx, String id) {
        JSONArray arr = loadIndex(ctx);
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o != null && safeId(id).equals(o.optString("id"))) return o;
        }
        return null;
    }
    public static synchronized void upsert(Context ctx, JSONObject item) {
        JSONArray arr = loadIndex(ctx);
        JSONArray out = new JSONArray();
        out.put(item);
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o != null && !item.optString("id").equals(o.optString("id"))) out.put(o);
        }
        saveIndex(ctx, out);
    }
    public static synchronized void patch(Context ctx, String id, String key, Object value) {
        JSONObject o = find(ctx, id);
        if (o == null) return;
        try { o.put(key, value); } catch (Exception ignored) {}
        upsert(ctx, o);
    }
    public static synchronized void remove(Context ctx, String id) {
        JSONArray arr = loadIndex(ctx);
        JSONArray out = new JSONArray();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o != null && !safeId(id).equals(o.optString("id"))) out.put(o);
        }
        saveIndex(ctx, out);
    }
    public static synchronized void removeByType(Context ctx, String type) {
        JSONArray arr = loadIndex(ctx);
        JSONArray out = new JSONArray();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o != null && !type.equals(o.optString("type"))) out.put(o);
        }
        saveIndex(ctx, out);
    }

    /* Mirror a downloaded episode into the Android Auto catalog so the
       car "downloaded offline" tab plays the local file with no network. */
    public static void updateAutoCatalogLocalPath(Context ctx, JSONObject item, String localPath) {
        try {
            SharedPreferences prefs = ctx.getSharedPreferences("saad_auto_catalog", Context.MODE_PRIVATE);
            JSONArray eps = new JSONArray(prefs.getString("episodes", "[]"));
            JSONArray out = new JSONArray();
            boolean seen = false;
            for (int i = 0; i < eps.length(); i++) {
                JSONObject o = eps.optJSONObject(i);
                if (o == null) continue;
                if (item.optString("id").equals(o.optString("id"))) {
                    seen = true;
                    if (localPath == null || localPath.isEmpty()) o.remove("localFilePath");
                    else o.put("localFilePath", localPath);
                }
                out.put(o);
            }
            if (!seen && localPath != null && !localPath.isEmpty()) {
                JSONObject o = new JSONObject();
                o.put("id", item.optString("id"));
                o.put("title", item.optString("title", ""));
                o.put("showTitle", item.optString("showTitle", ""));
                o.put("audioUrl", item.optString("url", ""));
                o.put("coverUrl", item.optString("coverUrl", ""));
                o.put("localFilePath", localPath);
                JSONArray withNew = new JSONArray();
                withNew.put(o);
                for (int i = 0; i < out.length() && withNew.length() < 60; i++) withNew.put(out.opt(i));
                out = withNew;
            }
            prefs.edit().putString("episodes", out.toString()).apply();
        } catch (Exception ignored) {}
    }
    public static void clearAutoCatalogLocalPaths(Context ctx) {
        try {
            SharedPreferences prefs = ctx.getSharedPreferences("saad_auto_catalog", Context.MODE_PRIVATE);
            JSONArray eps = new JSONArray(prefs.getString("episodes", "[]"));
            for (int i = 0; i < eps.length(); i++) {
                JSONObject o = eps.optJSONObject(i);
                if (o != null) o.remove("localFilePath");
            }
            prefs.edit().putString("episodes", eps.toString()).apply();
        } catch (Exception ignored) {}
    }

    private static long[] dirStats(File d, boolean countParts) {
        long bytes = 0; long count = 0;
        File[] files = d == null ? null : d.listFiles();
        if (files == null) return new long[]{0, 0};
        for (File f : files) {
            if (f.isDirectory()) { long[] s = dirStats(f, countParts); bytes += s[0]; count += s[1]; }
            else {
                bytes += f.length();
                if (countParts || !f.getName().endsWith(".part")) count++;
            }
        }
        return new long[]{bytes, count};
    }
    private static long orphanPartBytes(Context ctx) {
        long bytes = 0;
        for (File d : new File[]{cloudDir(ctx), podcastDir(ctx)}) {
            File[] files = d.listFiles();
            if (files == null) continue;
            for (File f : files) if (f.getName().endsWith(".part")) bytes += f.length();
        }
        return bytes;
    }
    public static JSONObject breakdown(Context ctx) {
        JSONObject o = new JSONObject();
        try {
            long[] cloud = dirStats(cloudDir(ctx), false);
            long[] pod = dirStats(podcastDir(ctx), false);
            long[] local = dirStats(localBooksDir(ctx), false);
            long cache = dirStats(ctx.getCacheDir(), true)[0] + orphanPartBytes(ctx);
            long available = 0;
            try { available = new StatFs(ctx.getFilesDir().getAbsolutePath()).getAvailableBytes(); }
            catch (Exception ignored) {}
            o.put("cloudBooksBytes", cloud[0]); o.put("cloudBooksCount", cloud[1]);
            o.put("podcastDownloadsBytes", pod[0]); o.put("podcastDownloadsCount", pod[1]);
            o.put("localImportedBooksBytes", local[0]); o.put("localImportedBooksCount", local[1]);
            o.put("appCacheBytes", cache);
            o.put("totalAppContentBytes", cloud[0] + pod[0] + local[0] + cache);
            o.put("deviceAvailableBytes", available);
        } catch (Exception ignored) {}
        return o;
    }
    private static void deleteContents(File d, boolean partsOnly) {
        File[] files = d == null ? null : d.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isDirectory()) { deleteContents(f, partsOnly); if (!partsOnly) f.delete(); }
            else if (!partsOnly || f.getName().endsWith(".part")) f.delete();
        }
    }
    /* Selective cleanup. Cache never touches login/progress/settings;
       local_books is never bulk-deleted here (user files, library-managed). */
    public static JSONObject clearCategory(Context ctx, String category) {
        try {
            if ("cache".equals(category)) {
                deleteContents(ctx.getCacheDir(), false);
                deleteContents(cloudDir(ctx), true);
                deleteContents(podcastDir(ctx), true);
            } else if ("podcast_downloads".equals(category)) {
                deleteContents(podcastDir(ctx), false);
                removeByType(ctx, "podcast_episode");
                clearAutoCatalogLocalPaths(ctx);
            } else if ("cloud_books_offline".equals(category)) {
                deleteContents(cloudDir(ctx), false);
                removeByType(ctx, "cloud_book");
            }
        } catch (Exception ignored) {}
        return breakdown(ctx);
    }
    public static List<JSONObject> queue(Context ctx) {
        List<JSONObject> out = new ArrayList<>();
        JSONArray arr = loadIndex(ctx);
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o == null) continue;
            try {
                File fin = finalFile(ctx, o.optString("id"), o.optString("type"), o.optString("fileExt"));
                File part = new File(fin.getParentFile(), fin.getName() + ".part");
                long downloaded = fin.exists() ? fin.length() : (part.exists() ? part.length() : 0);
                long total = o.optLong("totalBytes", 0);
                o.put("downloadedBytes", downloaded);
                o.put("progressPercent", total > 0
                    ? (int) Math.min(100, downloaded * 100 / total)
                    : ("completed".equals(o.optString("status")) ? 100 : 0));
                o.put("localPath", fin.exists() ? fin.getAbsolutePath() : "");
            } catch (Exception ignored) {}
            out.add(o);
        }
        return out;
    }
}
`;
  fs.writeFileSync(path.join(dlDir, "SaadDownloadStore.java"), store, "utf8");

  const worker = `package com.safaqatkitabiya.saad.downloads;

import android.app.Notification;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.work.ForegroundInfo;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import com.safaqatkitabiya.saad.MainActivity;
import com.safaqatkitabiya.saad.R;
import com.safaqatkitabiya.saad.SaadNativePlugin;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Iterator;

/* Task 9: true background resumable download (WorkManager). Streams to
   <file>.part with a 64KB buffer (never whole file in RAM); on resume it
   sends Range: bytes=<downloaded>- and continues on 206, restarts clean
   on 200. Foreground notification (dataSync) with pause/cancel actions,
   throttled progress. Survives the app being swiped away. */
public class SaadDownloadWorker extends Worker {
    public SaadDownloadWorker(@NonNull Context ctx, @NonNull WorkerParameters params) {
        super(ctx, params);
    }

    private Notification buildNotification(String id, String title, int percent, boolean done) {
        Context ctx = getApplicationContext();
        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent content = PendingIntent.getActivity(ctx, id.hashCode(), open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, SaadNotificationChannels.DOWNLOADS)
            .setSmallIcon(R.drawable.ic_stat_saad_download)
            .setContentTitle(title == null || title.isEmpty()
                ? ctx.getString(R.string.saad_downloads_channel) : title)
            .setContentText(done ? ctx.getString(R.string.saad_download_done)
                : percent + "%")
            .setContentIntent(content)
            .setOnlyAlertOnce(true)
            .setOngoing(!done)
            .setAutoCancel(done);
        if (!done) {
            b.setProgress(100, Math.max(0, percent), percent <= 0);
            b.addAction(0, ctx.getString(R.string.saad_download_pause),
                actionIntent(id, SaadDownloadActionReceiver.ACTION_PAUSE, 1));
            b.addAction(0, ctx.getString(R.string.saad_download_cancel),
                actionIntent(id, SaadDownloadActionReceiver.ACTION_CANCEL, 2));
        }
        return b.build();
    }
    private PendingIntent actionIntent(String id, String action, int salt) {
        Context ctx = getApplicationContext();
        Intent i = new Intent(ctx, SaadDownloadActionReceiver.class);
        i.setAction(action);
        i.putExtra("id", id);
        return PendingIntent.getBroadcast(ctx, id.hashCode() * 31 + salt, i,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    private int notifId(String id, boolean done) {
        int base = done ? 9800 : 9400;
        return base + ((id.hashCode() & 0x7fffffff) % 350);
    }
    private void foreground(String id, String title, int percent) {
        try {
            Notification n = buildNotification(id, title, percent, false);
            int nid = notifId(id, false);
            ForegroundInfo info = Build.VERSION.SDK_INT >= 29
                ? new ForegroundInfo(nid, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
                : new ForegroundInfo(nid, n);
            setForegroundAsync(info);
        } catch (Exception ignored) {}
    }

    @NonNull
    @Override
    public Result doWork() {
        Context ctx = getApplicationContext();
        SaadNotificationChannels.ensure(ctx);
        String id = SaadDownloadStore.safeId(getInputData().getString("id"));
        String type = getInputData().getString("type");
        if (type == null) type = "cloud_book";
        String title = getInputData().getString("title");
        String url = getInputData().getString("url");
        String ext = getInputData().getString("fileExt");
        if (url == null || !url.startsWith("https://")) {
            SaadDownloadStore.patch(ctx, id, "status", "failed");
            SaadNativePlugin.emitDownloadEvent("downloadStatusChanged", id, "failed", 0);
            return Result.failure();
        }
        File fin = SaadDownloadStore.finalFile(ctx, id, type, ext);
        File part = new File(fin.getParentFile(), fin.getName() + ".part");
        if (fin.exists() && fin.length() > 0) {
            SaadDownloadStore.patch(ctx, id, "status", "completed");
            return Result.success();
        }
        SaadDownloadStore.patch(ctx, id, "status", "downloading");
        SaadNativePlugin.emitDownloadEvent("downloadStatusChanged", id, "downloading", 0);
        foreground(id, title, 0);
        HttpURLConnection conn = null;
        try {
            long existing = part.exists() ? part.length() : 0;
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(20000);
            conn.setReadTimeout(60000);
            conn.setInstanceFollowRedirects(true);
            String headers = getInputData().getString("headers");
            if (headers != null && !headers.isEmpty()) {
                try {
                    JSONObject h = new JSONObject(headers);
                    Iterator<String> keys = h.keys();
                    while (keys.hasNext()) {
                        String k = keys.next();
                        conn.setRequestProperty(k, h.optString(k));
                    }
                } catch (Exception ignored) {}
            }
            if (existing > 0) conn.setRequestProperty("Range", "bytes=" + existing + "-");
            int code = conn.getResponseCode();
            boolean append = existing > 0 && code == 206;
            if (code != 200 && code != 206) {
                if (code >= 500 || code == 429) return Result.retry();
                SaadDownloadStore.patch(ctx, id, "status", "failed");
                SaadNativePlugin.emitDownloadEvent("downloadStatusChanged", id, "failed", 0);
                return Result.failure();
            }
            long total = conn.getContentLengthLong();
            if (total > 0) SaadDownloadStore.patch(ctx, id, "totalBytes",
                append ? existing + total : total);
            long downloaded = append ? existing : 0;
            long totalBytes = append ? existing + Math.max(0, total) : Math.max(0, total);
            long lastNotify = 0;
            int lastPercent = -1;
            try (InputStream in = conn.getInputStream();
                 FileOutputStream out = new FileOutputStream(part, append)) {
                byte[] buf = new byte[65536];
                int read;
                while ((read = in.read(buf)) != -1) {
                    if (isStopped()) {
                        out.flush();
                        JSONObject cur = SaadDownloadStore.find(ctx, id);
                        String st = cur == null ? "paused" : cur.optString("status", "paused");
                        if (!"cancelled".equals(st)) {
                            SaadDownloadStore.patch(ctx, id, "status", "paused");
                            SaadNativePlugin.emitDownloadEvent("downloadStatusChanged", id, "paused",
                                totalBytes > 0 ? (int) (downloaded * 100 / totalBytes) : 0);
                        }
                        return Result.success();
                    }
                    out.write(buf, 0, read);
                    downloaded += read;
                    int percent = totalBytes > 0 ? (int) Math.min(100, downloaded * 100 / totalBytes) : 0;
                    long now = System.currentTimeMillis();
                    if (now - lastNotify >= 600 || percent - lastPercent >= 2) {
                        lastNotify = now; lastPercent = percent;
                        foreground(id, title, percent);
                        SaadNativePlugin.emitDownloadEvent("downloadProgress", id, "downloading", percent);
                    }
                }
                out.flush();
            }
            if (totalBytes > 0 && downloaded < totalBytes) return Result.retry();
            if (fin.exists()) fin.delete();
            if (!part.renameTo(fin)) return Result.retry();
            JSONObject item = SaadDownloadStore.find(ctx, id);
            if (item != null) {
                try {
                    item.put("status", "completed");
                    item.put("totalBytes", fin.length());
                    item.put("localPath", fin.getAbsolutePath());
                } catch (Exception ignored) {}
                SaadDownloadStore.upsert(ctx, item);
                if ("podcast_episode".equals(type))
                    SaadDownloadStore.updateAutoCatalogLocalPath(ctx, item, fin.getAbsolutePath());
            }
            try {
                android.app.NotificationManager nm = (android.app.NotificationManager)
                    ctx.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.notify(notifId(id, true),
                    buildNotification(id, title, 100, true));
            } catch (Exception ignored) {}
            SaadNativePlugin.emitDownloadEvent("downloadStatusChanged", id, "completed", 100);
            return Result.success();
        } catch (Exception e) {
            SaadNativePlugin.emitDownloadEvent("downloadStatusChanged", id, "retrying", 0);
            return Result.retry();
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
}
`;
  fs.writeFileSync(path.join(dlDir, "SaadDownloadWorker.java"), worker, "utf8");

  const receiver = `package com.safaqatkitabiya.saad.downloads;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import androidx.work.WorkManager;

import com.safaqatkitabiya.saad.SaadNativePlugin;

import org.json.JSONObject;

import java.io.File;

/* Task 9: pause/cancel straight from the download notification.
   Pause keeps the .part file for Range resume; cancel deletes it. */
public class SaadDownloadActionReceiver extends BroadcastReceiver {
    public static final String ACTION_PAUSE = "com.safaqatkitabiya.saad.DOWNLOAD_PAUSE";
    public static final String ACTION_CANCEL = "com.safaqatkitabiya.saad.DOWNLOAD_CANCEL";

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (intent == null) return;
        String id = SaadDownloadStore.safeId(intent.getStringExtra("id"));
        try { WorkManager.getInstance(ctx).cancelUniqueWork("saad_dl_" + id); }
        catch (Exception ignored) {}
        if (ACTION_CANCEL.equals(intent.getAction())) {
            JSONObject item = SaadDownloadStore.find(ctx, id);
            if (item != null) {
                File fin = SaadDownloadStore.finalFile(ctx, id,
                    item.optString("type"), item.optString("fileExt"));
                new File(fin.getParentFile(), fin.getName() + ".part").delete();
            }
            SaadDownloadStore.patch(ctx, id, "status", "cancelled");
            SaadNativePlugin.emitDownloadEvent("downloadStatusChanged", id, "cancelled", 0);
        } else {
            SaadDownloadStore.patch(ctx, id, "status", "paused");
            SaadNativePlugin.emitDownloadEvent("downloadStatusChanged", id, "paused", 0);
        }
    }
}
`;
  fs.writeFileSync(path.join(dlDir, "SaadDownloadActionReceiver.java"), receiver, "utf8");

  const scheduler = `package com.safaqatkitabiya.saad.reminders;

import android.content.Context;
import android.content.SharedPreferences;

import androidx.work.BackoffPolicy;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;
import java.util.concurrent.TimeUnit;

/* Task 9: daily reading reminder via WorkManager only — never
   SCHEDULE_EXACT_ALARM (Google Play policy). OneTimeWorkRequest chained
   day by day (far tighter than PeriodicWorkRequest), survives reboot.
   daysOfWeek uses JS getDay() values: 0=Sunday .. 6=Saturday. */
public final class SaadReminderScheduler {
    public static final String PREFS = "saad_reminder_prefs";
    public static final String UNIQUE_DAILY = "saad_daily_reading_reminder";
    public static final String UNIQUE_SNOOZE = "saad_reading_reminder_snooze";
    private SaadReminderScheduler() {}

    public static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
    public static JSONObject config(Context ctx) {
        SharedPreferences p = prefs(ctx);
        JSONObject o = new JSONObject();
        try {
            o.put("enabled", p.getBoolean("enabled", false));
            o.put("hour", p.getInt("hour", 21));
            o.put("minute", p.getInt("minute", 30));
            o.put("daysOfWeek", p.getString("daysOfWeek", "0,1,2,3,4,5,6"));
            o.put("skipIfReadToday", p.getBoolean("skipIfReadToday", true));
            o.put("lastBookTitle", p.getString("lastBookTitle", ""));
            o.put("lastReadDay", p.getInt("lastReadDay", 0));
        } catch (Exception ignored) {}
        return o;
    }
    public static int todayKey() {
        Calendar c = Calendar.getInstance();
        return c.get(Calendar.YEAR) * 10000
            + (c.get(Calendar.MONTH) + 1) * 100 + c.get(Calendar.DAY_OF_MONTH);
    }
    public static void markReadToday(Context ctx, String bookTitle) {
        SharedPreferences.Editor e = prefs(ctx).edit().putInt("lastReadDay", todayKey());
        if (bookTitle != null && !bookTitle.trim().isEmpty())
            e.putString("lastBookTitle", bookTitle.trim());
        e.apply();
    }
    private static boolean dayAllowed(String days, int jsDay) {
        if (days == null || days.trim().isEmpty()) return true;
        for (String d : days.split(",")) {
            try { if (Integer.parseInt(d.trim()) == jsDay) return true; }
            catch (Exception ignored) {}
        }
        return false;
    }
    public static void scheduleNext(Context ctx) {
        SharedPreferences p = prefs(ctx);
        WorkManager wm = WorkManager.getInstance(ctx);
        if (!p.getBoolean("enabled", false)) {
            wm.cancelUniqueWork(UNIQUE_DAILY);
            wm.cancelUniqueWork(UNIQUE_SNOOZE);
            return;
        }
        int hour = Math.max(0, Math.min(23, p.getInt("hour", 21)));
        int minute = Math.max(0, Math.min(59, p.getInt("minute", 30)));
        String days = p.getString("daysOfWeek", "0,1,2,3,4,5,6");
        Calendar next = Calendar.getInstance();
        next.set(Calendar.HOUR_OF_DAY, hour);
        next.set(Calendar.MINUTE, minute);
        next.set(Calendar.SECOND, 0);
        next.set(Calendar.MILLISECOND, 0);
        long now = System.currentTimeMillis();
        for (int i = 0; i < 8; i++) {
            int jsDay = next.get(Calendar.DAY_OF_WEEK) - 1;
            if (next.getTimeInMillis() > now + 60_000L && dayAllowed(days, jsDay)) break;
            next.add(Calendar.DAY_OF_YEAR, 1);
        }
        long delay = Math.max(60_000L, next.getTimeInMillis() - now);
        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(SaadReminderWorker.class)
            .setInitialDelay(delay, TimeUnit.MILLISECONDS)
            .setInputData(new Data.Builder().putBoolean("snooze", false).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .addTag(UNIQUE_DAILY)
            .build();
        wm.enqueueUniqueWork(UNIQUE_DAILY, ExistingWorkPolicy.REPLACE, req);
    }
    /* Per-book reminders: each book has its own daily chain. Config is
       a JSON array stored by the web layer; work names are tracked so
       removed books are cancelled, never left firing. */
    public static String bookWorkName(String bookId) {
        return "saad_book_reminder_" + Integer.toHexString(String.valueOf(bookId).hashCode());
    }
    public static JSONArray bookReminders(Context ctx) {
        try { return new JSONArray(prefs(ctx).getString("bookRemindersJson", "[]")); }
        catch (Exception e) { return new JSONArray(); }
    }
    public static JSONObject bookReminder(Context ctx, String bookId) {
        JSONArray arr = bookReminders(ctx);
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o != null && String.valueOf(bookId).equals(o.optString("bookId", ""))) return o;
        }
        return null;
    }
    public static void markBookReadToday(Context ctx, String bookId) {
        if (bookId == null || bookId.trim().isEmpty()) return;
        prefs(ctx).edit()
            .putInt("lastReadBookDay_" + Integer.toHexString(bookId.hashCode()), todayKey())
            .apply();
    }
    public static boolean bookReadToday(Context ctx, String bookId) {
        return prefs(ctx).getInt(
            "lastReadBookDay_" + Integer.toHexString(String.valueOf(bookId).hashCode()), 0)
            == todayKey();
    }
    public static void scheduleBookReminders(Context ctx) {
        SharedPreferences p = prefs(ctx);
        WorkManager wm = WorkManager.getInstance(ctx);
        JSONArray arr = bookReminders(ctx);
        // Cancel only chains whose book was removed/disabled; live chains
        // are REPLACE-rescheduled below with the same target time.
        java.util.HashSet<String> liveNames = new java.util.HashSet<>();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o != null && o.optBoolean("enabled", true) && !o.optString("bookId", "").isEmpty())
                liveNames.add(bookWorkName(o.optString("bookId", "")));
        }
        String previous = p.getString("bookReminderWorkNames", "");
        if (previous != null && !previous.isEmpty()) {
            for (String name : previous.split(",")) {
                String n = name.trim();
                if (!n.isEmpty() && !liveNames.contains(n)) wm.cancelUniqueWork(n);
            }
        }
        StringBuilder names = new StringBuilder();
        long now = System.currentTimeMillis();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o == null || !o.optBoolean("enabled", true)) continue;
            String bookId = o.optString("bookId", "");
            if (bookId.isEmpty()) continue;
            int hour = Math.max(0, Math.min(23, o.optInt("hour", 21)));
            int minute = Math.max(0, Math.min(59, o.optInt("minute", 0)));
            String days = o.optString("daysOfWeek", "0,1,2,3,4,5,6");
            Calendar next = Calendar.getInstance();
            next.set(Calendar.HOUR_OF_DAY, hour);
            next.set(Calendar.MINUTE, minute);
            next.set(Calendar.SECOND, 0);
            next.set(Calendar.MILLISECOND, 0);
            for (int d = 0; d < 8; d++) {
                int jsDay = next.get(Calendar.DAY_OF_WEEK) - 1;
                if (next.getTimeInMillis() > now + 60_000L && dayAllowed(days, jsDay)) break;
                next.add(Calendar.DAY_OF_YEAR, 1);
            }
            long delay = Math.max(60_000L, next.getTimeInMillis() - now);
            String name = bookWorkName(bookId);
            OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(SaadReminderWorker.class)
                .setInitialDelay(delay, TimeUnit.MILLISECONDS)
                .setInputData(new Data.Builder()
                    .putBoolean("snooze", false)
                    .putString("bookId", bookId)
                    .putString("bookTitle", o.optString("title", ""))
                    .putString("origin", o.optString("origin", "safaqat_cloud"))
                    .build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .addTag(name)
                .build();
            wm.enqueueUniqueWork(name, ExistingWorkPolicy.REPLACE, req);
            if (names.length() > 0) names.append(",");
            names.append(name);
        }
        p.edit().putString("bookReminderWorkNames", names.toString()).apply();
    }
    public static void snoozeBook30(Context ctx, String bookId, String bookTitle, String origin) {
        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(SaadReminderWorker.class)
            .setInitialDelay(30, TimeUnit.MINUTES)
            .setInputData(new Data.Builder()
                .putBoolean("snooze", true)
                .putString("bookId", bookId == null ? "" : bookId)
                .putString("bookTitle", bookTitle == null ? "" : bookTitle)
                .putString("origin", origin == null ? "safaqat_cloud" : origin)
                .build())
            .addTag(bookWorkName(bookId) + "_snooze")
            .build();
        WorkManager.getInstance(ctx).enqueueUniqueWork(
            bookWorkName(bookId) + "_snooze", ExistingWorkPolicy.REPLACE, req);
    }
    public static void snooze30(Context ctx) {
        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(SaadReminderWorker.class)
            .setInitialDelay(30, TimeUnit.MINUTES)
            .setInputData(new Data.Builder().putBoolean("snooze", true).build())
            .addTag(UNIQUE_SNOOZE)
            .build();
        WorkManager.getInstance(ctx)
            .enqueueUniqueWork(UNIQUE_SNOOZE, ExistingWorkPolicy.REPLACE, req);
    }
}
`;
  fs.writeFileSync(path.join(remDir, "SaadReminderScheduler.java"), scheduler, "utf8");

  const reminderWorker = `package com.safaqatkitabiya.saad.reminders;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import com.safaqatkitabiya.saad.MainActivity;
import com.safaqatkitabiya.saad.R;
import com.safaqatkitabiya.saad.downloads.SaadNotificationChannels;

import java.util.Calendar;

/* Task 9: reading-wird reminder. Skips the day when the user already read
   (skipIfReadToday), opens saad://continue-reading on tap / action, and
   offers "snooze 30 minutes" without opening the app. */
public class SaadReminderWorker extends Worker {
    public SaadReminderWorker(@NonNull Context ctx, @NonNull WorkerParameters params) {
        super(ctx, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context ctx = getApplicationContext();
        SaadNotificationChannels.ensure(ctx);
        boolean snooze = getInputData().getBoolean("snooze", false);
        String bookId = getInputData().getString("bookId");
        boolean perBook = bookId != null && !bookId.isEmpty();
        SharedPreferences p = SaadReminderScheduler.prefs(ctx);
        try {
            if (perBook) return doBookWork(ctx, snooze, bookId);
            if (!p.getBoolean("enabled", false)) return Result.success();
            if (!snooze) {
                String days = p.getString("daysOfWeek", "0,1,2,3,4,5,6");
                int jsDay = Calendar.getInstance().get(Calendar.DAY_OF_WEEK) - 1;
                boolean allowed = days == null || days.trim().isEmpty();
                if (!allowed) {
                    for (String d : days.split(",")) {
                        try { if (Integer.parseInt(d.trim()) == jsDay) { allowed = true; break; } }
                        catch (Exception ignored) {}
                    }
                }
                boolean readToday = p.getInt("lastReadDay", 0) == SaadReminderScheduler.todayKey();
                if (!allowed || (readToday && p.getBoolean("skipIfReadToday", true))) {
                    SaadReminderScheduler.scheduleNext(ctx);
                    return Result.success();
                }
            }
            String book = p.getString("lastBookTitle", "");
            String text = book == null || book.trim().isEmpty()
                ? ctx.getString(R.string.saad_reminder_text)
                : ctx.getString(R.string.saad_reminder_text_book, book.trim());
            Intent open = new Intent(ctx, MainActivity.class);
            open.setAction(Intent.ACTION_VIEW);
            open.setData(Uri.parse("saad://continue-reading"));
            open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent content = PendingIntent.getActivity(ctx, 9301, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Intent snoozeIntent = new Intent(ctx, SaadReminderActionReceiver.class);
            snoozeIntent.setAction(SaadReminderActionReceiver.ACTION_SNOOZE);
            PendingIntent snoozePi = PendingIntent.getBroadcast(ctx, 9302, snoozeIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification n = new NotificationCompat.Builder(ctx, SaadNotificationChannels.REMINDERS)
                .setSmallIcon(R.drawable.ic_stat_saad_reminder)
                .setContentTitle(ctx.getString(R.string.saad_reminder_title))
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setContentIntent(content)
                .setAutoCancel(true)
                .addAction(0, ctx.getString(R.string.saad_reminder_continue), content)
                .addAction(0, ctx.getString(R.string.saad_reminder_snooze), snoozePi)
                .build();
            NotificationManager nm =
                (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(8300, n);
        } catch (Exception ignored) {
        } finally {
            if (!snooze) {
                try { SaadReminderScheduler.scheduleNext(ctx); } catch (Exception ignored) {}
            }
        }
        return Result.success();
    }

    /* Per-book reminder: fires only while that book's reminder stays
       enabled, honours its days and skip-if-read-this-book-today, and
       tapping opens the book itself. */
    private Result doBookWork(Context ctx, boolean snooze, String bookId) {
        try {
            org.json.JSONObject cfg = SaadReminderScheduler.bookReminder(ctx, bookId);
            if (cfg == null || !cfg.optBoolean("enabled", true)) return Result.success();
            String title = cfg.optString("title", getInputData().getString("bookTitle"));
            String origin = cfg.optString("origin", "safaqat_cloud");
            if (!snooze) {
                String days = cfg.optString("daysOfWeek", "0,1,2,3,4,5,6");
                int jsDay = Calendar.getInstance().get(Calendar.DAY_OF_WEEK) - 1;
                boolean allowed = days.trim().isEmpty();
                if (!allowed) {
                    for (String d : days.split(",")) {
                        try { if (Integer.parseInt(d.trim()) == jsDay) { allowed = true; break; } }
                        catch (Exception ignored) {}
                    }
                }
                boolean skip = cfg.optBoolean("skipIfReadToday", true)
                    && SaadReminderScheduler.bookReadToday(ctx, bookId);
                if (!allowed || skip) return Result.success();
            }
            String text = title == null || title.trim().isEmpty()
                ? ctx.getString(R.string.saad_reminder_text)
                : ctx.getString(R.string.saad_reminder_text_book, title.trim());
            String route = "local_device".equals(origin)
                ? "saad://local-book/" + Uri.encode(bookId)
                : "saad://book/" + Uri.encode(bookId);
            Intent open = new Intent(ctx, MainActivity.class);
            open.setAction(Intent.ACTION_VIEW);
            open.setData(Uri.parse(route));
            open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int base = 9400 + (Math.abs(bookId.hashCode()) % 400);
            PendingIntent content = PendingIntent.getActivity(ctx, base, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Intent snoozeIntent = new Intent(ctx, SaadReminderActionReceiver.class);
            snoozeIntent.setAction(SaadReminderActionReceiver.ACTION_SNOOZE);
            snoozeIntent.putExtra("bookId", bookId);
            snoozeIntent.putExtra("bookTitle", title == null ? "" : title);
            snoozeIntent.putExtra("origin", origin);
            snoozeIntent.setData(Uri.parse("saad://reminder-snooze/" + Uri.encode(bookId)));
            PendingIntent snoozePi = PendingIntent.getBroadcast(ctx, base + 400, snoozeIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification n = new NotificationCompat.Builder(ctx, SaadNotificationChannels.REMINDERS)
                .setSmallIcon(R.drawable.ic_stat_saad_reminder)
                .setContentTitle(ctx.getString(R.string.saad_reminder_title))
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setContentIntent(content)
                .setAutoCancel(true)
                .addAction(0, ctx.getString(R.string.saad_reminder_continue), content)
                .addAction(0, ctx.getString(R.string.saad_reminder_snooze), snoozePi)
                .build();
            NotificationManager nm =
                (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(8400 + (Math.abs(bookId.hashCode()) % 400), n);
        } catch (Exception ignored) {
        } finally {
            if (!snooze) {
                try { SaadReminderScheduler.scheduleBookReminders(ctx); } catch (Exception ignored) {}
            }
        }
        return Result.success();
    }
}
`;
  fs.writeFileSync(path.join(remDir, "SaadReminderWorker.java"), reminderWorker, "utf8");

  const reminderReceiver = `package com.safaqatkitabiya.saad.reminders;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/* Task 9: "snooze 30 minutes" from the reminder notification, silently,
   without opening the app. */
public class SaadReminderActionReceiver extends BroadcastReceiver {
    public static final String ACTION_SNOOZE = "com.safaqatkitabiya.saad.REMINDER_SNOOZE";

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (intent == null || !ACTION_SNOOZE.equals(intent.getAction())) return;
        try {
            NotificationManager nm =
                (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(9300);
        } catch (Exception ignored) {}
        String bookId = intent.getStringExtra("bookId");
        if (bookId != null && !bookId.isEmpty()) {
            try {
                NotificationManager nm =
                    (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.cancel(8400 + (Math.abs(bookId.hashCode()) % 400));
            } catch (Exception ignored) {}
            SaadReminderScheduler.snoozeBook30(ctx, bookId,
                intent.getStringExtra("bookTitle"), intent.getStringExtra("origin"));
        } else {
            SaadReminderScheduler.snooze30(ctx);
        }
    }
}
`;
  fs.writeFileSync(path.join(remDir, "SaadReminderActionReceiver.java"), reminderReceiver, "utf8");
  console.log("[SAAD Android] Generated downloads/ + reminders/ (Task 9 WorkManager).");
}


/* Task 10+: stats + 3 home widgets (RemoteViews only, no Compose/Glance,
   so APK stays light). Snapshot lives in filesDir so widgets work
   offline with the app closed; cloud books expose title/author/cover/
   progress only — never excerpt or file/R2 link.
   Includes per-appWidgetId configuration activity (reconfigurable),
   3 glass intensities (clear/frosted/solid), responsive slim 4x1 /
   medium 4x2 / large 4x3-4x4 layouts (API 31+ SizeF map + fallback),
   and multi-novel continue-reading list (up to 4) in large mode. */
function writeSaadWidgets() {
  const dir = path.join(JAVA_PKG_DIR, "widgets");
  ensureDir(dir);
  const store = `package com.safaqatkitabiya.saad.widgets;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Bundle;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public final class SaadWidgetDataStore {
    private SaadWidgetDataStore() {}
    public static File snapshotFile(Context ctx) {
        return new File(ctx.getFilesDir(), "saad_widgets_snapshot.json");
    }
    public static File statsFile(Context ctx) {
        return new File(ctx.getFilesDir(), "saad_stats_store.json");
    }
    private static String readUtf8(File f) throws Exception {
        try (FileInputStream in = new FileInputStream(f);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }
    private static void writeUtf8Atomic(File tmp, File dest, String content) throws Exception {
        byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(bytes);
            out.flush();
        }
        if (!tmp.renameTo(dest)) {
            try (FileOutputStream out = new FileOutputStream(dest)) {
                out.write(bytes);
                out.flush();
            }
            tmp.delete();
        }
    }
    public static synchronized JSONObject snapshot(Context ctx) {
        try {
            File f = snapshotFile(ctx);
            if (!f.exists()) return new JSONObject();
            return new JSONObject(readUtf8(f));
        } catch (Exception e) { return new JSONObject(); }
    }
    public static synchronized void saveSnapshot(Context ctx, JSONObject snap) {
        try {
            File tmp = new File(ctx.getFilesDir(), "saad_widgets_snapshot.json.tmp");
            writeUtf8Atomic(tmp, snapshotFile(ctx), snap.toString());
            ctx.getSharedPreferences("saad_widgets", Context.MODE_PRIVATE).edit()
                .putLong("lastUpdateMs", System.currentTimeMillis()).apply();
        } catch (Exception ignored) {}
    }
    /* Native listening counter: seconds per local day + monotonic seq,
       written by the Media3 service even while locked / in Android Auto. */
    public static synchronized JSONObject statsStore(Context ctx) {
        try {
            File f = statsFile(ctx);
            if (!f.exists()) return new JSONObject().put("days", new JSONObject()).put("seq", 0);
            return new JSONObject(readUtf8(f));
        } catch (Exception e) {
            try { return new JSONObject().put("days", new JSONObject()).put("seq", 0); }
            catch (Exception x) { return new JSONObject(); }
        }
    }
    public static synchronized void addListeningSeconds(Context ctx, long seconds) {
        addListeningSeconds(ctx, seconds, true);
    }
    public static synchronized void addListeningSeconds(Context ctx, long seconds, boolean broadcast) {
        if (seconds <= 0) return;
        try {
            JSONObject root = statsStore(ctx);
            JSONObject days = root.optJSONObject("days");
            if (days == null) { days = new JSONObject(); root.put("days", days); }
            String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
            days.put(today, days.optLong(today, 0) + seconds);
            root.put("seq", root.optLong("seq", 0) + 1);
            File tmp = new File(ctx.getFilesDir(), "saad_stats_store.json.tmp");
            writeUtf8Atomic(tmp, statsFile(ctx), root.toString());
            // Reflect today's native minutes into the widget snapshot.
            JSONObject snap = snapshot(ctx);
            JSONObject stats = snap.optJSONObject("stats");
            if (stats != null) {
                long podMin = days.optLong(today, 0) / 60;
                long shown = Math.max(stats.optLong("podcastMinutesToday", 0), podMin);
                stats.put("podcastMinutesToday", shown);
                long readingMin = stats.optLong("readingMinutesToday", 0);
                long total = readingMin + shown;
                stats.put("totalMinutesToday", total);
                long goal = Math.max(1, stats.optLong("dailyGoalMinutes", 20));
                stats.put("goalPercent", Math.min(100, total * 100 / goal));
                JSONArray last7 = stats.optJSONArray("last7Days");
                if (last7 != null) {
                    for (int i = 0; i < last7.length(); i++) {
                        JSONObject d = last7.optJSONObject(i);
                        if (d != null && today.equals(d.optString("date"))) {
                            d.put("podcastMinutes", shown);
                            d.put("totalMinutes", total);
                            d.put("goalMet", total >= goal);
                            break;
                        }
                    }
                }
                snap.put("stats", stats);
                saveSnapshot(ctx, snap);
            }
        } catch (Exception ignored) {}
        if (broadcast) updateAll(ctx);
    }
    /* Downscaled cover thumb (<45KB, max 240x240) so RemoteViews never
       risks TransactionTooLargeException while keeping podcast artwork crisp.
       Public HTTPS covers only. */
    public static String cacheThumb(Context ctx, String key, String url) {
        if (url == null || !url.startsWith("https://")) return "";
        String lower = url.toLowerCase(Locale.US);
        if (lower.contains(".r2.dev") || lower.contains("r2.cloudflarestorage.com")
                || lower.contains("firebasestorage.googleapis.com")) return "";
        try {
            File thumbs = new File(ctx.getFilesDir(), "widget_thumbs");
            if (!thumbs.exists()) thumbs.mkdirs();
            File out = new File(thumbs, key.replaceAll("[^A-Za-z0-9_-]", "_") + ".jpg");
            if (out.exists() && out.length() > 0 && out.length() < 45000) return out.getAbsolutePath();
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(6000); c.setReadTimeout(6000);
            try (InputStream in = c.getInputStream()) {
                Bitmap bmp = BitmapFactory.decodeStream(in);
                if (bmp == null) return "";
                float scale = Math.min(240f / bmp.getWidth(), 240f / bmp.getHeight());
                if (scale < 1f) bmp = Bitmap.createScaledBitmap(bmp,
                    Math.max(1, (int) (bmp.getWidth() * scale)),
                    Math.max(1, (int) (bmp.getHeight() * scale)), true);
                try (FileOutputStream fos = new FileOutputStream(out)) {
                    bmp.compress(Bitmap.CompressFormat.JPEG, 74, fos);
                }
                return out.length() < 60000 ? out.getAbsolutePath() : "";
            }
        } catch (Exception e) { return ""; }
    }
    public static Bitmap thumbBitmap(Context ctx, String path) {
        return thumbBitmap(ctx, path, 120, 164);
    }
    /* Decode as RGB_565 and cap to slot size so API 31+ multi-size RemoteViews
       maps stay far below Binder TransactionTooLargeException limits. */
    public static Bitmap thumbBitmap(Context ctx, String path, int maxW, int maxH) {
        try {
            if (path == null || path.isEmpty()) return null;
            File thumbs = new File(ctx.getFilesDir(), "widget_thumbs");
            File f = new File(path);
            if (!f.exists() || f.length() > 60000) return null;
            if (!f.getCanonicalPath().startsWith(thumbs.getCanonicalPath() + File.separator)) return null;
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(f.getAbsolutePath(), bounds);
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;
            int sample = 1;
            int w = Math.max(1, maxW), h = Math.max(1, maxH);
            while (bounds.outWidth / (sample * 2) >= w && bounds.outHeight / (sample * 2) >= h) {
                sample *= 2;
            }
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            opts.inPreferredConfig = Bitmap.Config.RGB_565;
            Bitmap bmp = BitmapFactory.decodeFile(f.getAbsolutePath(), opts);
            if (bmp == null) return null;
            float scale = Math.min((float) w / bmp.getWidth(), (float) h / bmp.getHeight());
            if (scale < 1f) {
                Bitmap scaled = Bitmap.createScaledBitmap(bmp,
                    Math.max(1, Math.round(bmp.getWidth() * scale)),
                    Math.max(1, Math.round(bmp.getHeight() * scale)), true);
                if (scaled != bmp) bmp.recycle();
                return scaled;
            }
            return bmp;
        } catch (Exception e) { return null; }
    }
    /* Center-cropped rounded background artwork for the podcast player widget.
       Keeps API 24+ rounded corners matching the 22dp card silhouette while
       staying compact (~30-70KB per size) for API 31+ multi-size RemoteViews. */
    public static Bitmap roundedBgBitmap(Context ctx, String path, int targetW, int targetH, float radiusPx) {
        Bitmap src = thumbBitmap(ctx, path, Math.max(targetW, targetH), Math.max(targetW, targetH));
        if (src == null) return null;
        try {
            int w = Math.max(1, Math.min(200, targetW));
            int h = Math.max(1, Math.min(140, targetH));
            Bitmap out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            android.graphics.Canvas canvas = new android.graphics.Canvas(out);
            android.graphics.BitmapShader shader = new android.graphics.BitmapShader(
                src, android.graphics.Shader.TileMode.CLAMP, android.graphics.Shader.TileMode.CLAMP);
            float scale = Math.max((float) w / src.getWidth(), (float) h / src.getHeight());
            float dx = (w - src.getWidth() * scale) * 0.5f;
            float dy = (h - src.getHeight() * scale) * 0.5f;
            android.graphics.Matrix m = new android.graphics.Matrix();
            m.setScale(scale, scale);
            m.postTranslate(dx, dy);
            shader.setLocalMatrix(m);
            android.graphics.Paint paint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
            paint.setShader(shader);
            float r = Math.max(0f, Math.min(radiusPx, Math.min(w, h) * 0.5f));
            canvas.drawRoundRect(new android.graphics.RectF(0f, 0f, w, h), r, r, paint);
            return out;
        } catch (Exception e) {
            return null;
        } finally {
            if (!src.isRecycled()) src.recycle();
        }
    }
    public static void updateWidget(Context ctx, int appWidgetId) {
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            AppWidgetProviderInfo info = mgr.getAppWidgetInfo(appWidgetId);
            if (info == null || info.provider == null) return;
            String cls = info.provider.getClassName();
            JSONObject snap = snapshot(ctx);
            Bundle opts = null;
            try { opts = mgr.getAppWidgetOptions(appWidgetId); } catch (Exception ignored) {}
            SaadWidgetBase provider;
            if (SaadContinueReadingWidgetProvider.class.getName().equals(cls)) {
                provider = new SaadContinueReadingWidgetProvider();
            } else if (SaadPodcastWidgetProvider.class.getName().equals(cls)) {
                provider = new SaadPodcastWidgetProvider();
            } else if (SaadStatsWidgetProvider.class.getName().equals(cls)) {
                provider = new SaadStatsWidgetProvider();
            } else {
                return;
            }
            mgr.updateAppWidget(appWidgetId, provider.buildResponsive(ctx, mgr, appWidgetId, snap, opts));
        } catch (Exception ignored) {}
    }
    public static void updateAll(Context ctx) {
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            Class<?>[] providers = {
                SaadContinueReadingWidgetProvider.class,
                SaadPodcastWidgetProvider.class,
                SaadStatsWidgetProvider.class
            };
            for (Class<?> p : providers) {
                int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, p));
                if (ids.length == 0) continue; // battery: only installed widgets
                android.content.Intent intent = new android.content.Intent(
                    ctx, p).setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
                    .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
                ctx.sendBroadcast(intent);
            }
        } catch (Exception ignored) {}
    }
    public static int installedCount(Context ctx, Class<?> provider) {
        try {
            return AppWidgetManager.getInstance(ctx)
                .getAppWidgetIds(new ComponentName(ctx, provider)).length;
        } catch (Exception e) { return 0; }
    }
}
`;
  fs.writeFileSync(path.join(dir, "SaadWidgetDataStore.java"), store, "utf8");

  const prefs = `package com.safaqatkitabiya.saad.widgets;

import android.content.Context;
import android.content.SharedPreferences;

import com.safaqatkitabiya.saad.R;

/* Per-appWidgetId preferences. Defaults match the audited glass widgets
   so existing installed widgets keep their exact current look. */
public final class SaadWidgetPrefs {
    public static final String PREFS_NAME = "saad_widget_prefs";

    public static final String GLASS_CLEAR = "clear";
    public static final String GLASS_FROSTED = "frosted";
    public static final String GLASS_SOLID = "solid";

    public static final String READING_LIST = "list";
    public static final String READING_SINGLE = "single";

    public static final String STATS_TODAY = "today";
    public static final String STATS_STREAK = "streak";

    private SaadWidgetPrefs() {}

    private static SharedPreferences sp(Context ctx) {
        return ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }
    private static String kGlass(int id) { return "w_" + id + "_glass"; }
    private static String kCover(int id) { return "w_" + id + "_cover"; }
    private static String kReadingMode(int id) { return "w_" + id + "_reading_mode"; }
    private static String kStatsFocus(int id) { return "w_" + id + "_stats_focus"; }
    private static String kControls(int id) { return "w_" + id + "_podcast_controls"; }
    private static String kArtworkBg(int id) { return "w_" + id + "_podcast_art_bg"; }

    public static String sanitizeGlass(String v) {
        if (GLASS_CLEAR.equals(v) || GLASS_SOLID.equals(v)) return v;
        return GLASS_FROSTED;
    }
    public static String sanitizeReadingMode(String v) {
        return READING_SINGLE.equals(v) ? READING_SINGLE : READING_LIST;
    }
    public static String sanitizeStatsFocus(String v) {
        return STATS_STREAK.equals(v) ? STATS_STREAK : STATS_TODAY;
    }

    public static String getGlass(Context ctx, int id) {
        return sanitizeGlass(sp(ctx).getString(kGlass(id), GLASS_FROSTED));
    }
    public static void setGlass(Context ctx, int id, String glass) {
        sp(ctx).edit().putString(kGlass(id), sanitizeGlass(glass)).apply();
    }

    public static boolean getShowCover(Context ctx, int id) {
        return sp(ctx).getBoolean(kCover(id), true);
    }
    public static void setShowCover(Context ctx, int id, boolean show) {
        sp(ctx).edit().putBoolean(kCover(id), show).apply();
    }

    public static String getReadingMode(Context ctx, int id) {
        return sanitizeReadingMode(sp(ctx).getString(kReadingMode(id), READING_LIST));
    }
    public static void setReadingMode(Context ctx, int id, String mode) {
        sp(ctx).edit().putString(kReadingMode(id), sanitizeReadingMode(mode)).apply();
    }

    public static String getStatsFocus(Context ctx, int id) {
        return sanitizeStatsFocus(sp(ctx).getString(kStatsFocus(id), STATS_TODAY));
    }
    public static void setStatsFocus(Context ctx, int id, String focus) {
        sp(ctx).edit().putString(kStatsFocus(id), sanitizeStatsFocus(focus)).apply();
    }

    public static boolean getShowControls(Context ctx, int id) {
        return sp(ctx).getBoolean(kControls(id), true);
    }
    public static void setShowControls(Context ctx, int id, boolean show) {
        sp(ctx).edit().putBoolean(kControls(id), show).apply();
    }

    public static boolean getArtworkBg(Context ctx, int id) {
        return sp(ctx).getBoolean(kArtworkBg(id), true);
    }
    public static void setArtworkBg(Context ctx, int id, boolean enabled) {
        sp(ctx).edit().putBoolean(kArtworkBg(id), enabled).apply();
    }

    public static int bgDrawableFor(String glass) {
        if (GLASS_CLEAR.equals(glass)) return R.drawable.widget_bg_clear;
        if (GLASS_SOLID.equals(glass)) return R.drawable.widget_bg_solid;
        return R.drawable.widget_bg;
    }

    public static void delete(Context ctx, int id) {
        sp(ctx).edit()
            .remove(kGlass(id))
            .remove(kCover(id))
            .remove(kReadingMode(id))
            .remove(kStatsFocus(id))
            .remove(kControls(id))
            .remove(kArtworkBg(id))
            .apply();
    }
    public static void deleteAll(Context ctx, int[] ids) {
        if (ids == null || ids.length == 0) return;
        SharedPreferences.Editor ed = sp(ctx).edit();
        for (int id : ids) {
            ed.remove(kGlass(id))
                .remove(kCover(id))
                .remove(kReadingMode(id))
                .remove(kStatsFocus(id))
                .remove(kControls(id))
                .remove(kArtworkBg(id));
        }
        ed.apply();
    }
}
`;
  fs.writeFileSync(path.join(dir, "SaadWidgetPrefs.java"), prefs, "utf8");

  const baseOnly = `package com.safaqatkitabiya.saad.widgets;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;

import com.safaqatkitabiya.saad.MainActivity;
import com.safaqatkitabiya.saad.R;

import org.json.JSONObject;

import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

public abstract class SaadWidgetBase extends AppWidgetProvider {
    public static final int SIZE_SLIM = 0;
    public static final int SIZE_MEDIUM = 1;
    public static final int SIZE_LARGE = 2;

    public static int selectSizeBucket(Bundle opts) {
        if (opts == null) return SIZE_MEDIUM;
        int minH = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0);
        if (minH <= 0) return SIZE_MEDIUM;
        if (minH < 84) return SIZE_SLIM;
        if (minH < 168) return SIZE_MEDIUM;
        return SIZE_LARGE;
    }
    protected static int widgetRequestCode(int providerBase, int appWidgetId, int slot) {
        return providerBase + ((appWidgetId & 0x1FFF) * 16) + (slot & 0x0F);
    }
    protected PendingIntent openApp(Context ctx, String uri, int code) {
        Intent i = new Intent(ctx, MainActivity.class);
        i.setAction(Intent.ACTION_VIEW);
        i.setData(Uri.parse(uri));
        i.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(ctx, code, i,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    protected void applyGlass(Context ctx, RemoteViews v, int appWidgetId) {
        String glass = SaadWidgetPrefs.getGlass(ctx, appWidgetId);
        v.setInt(R.id.widget_root, "setBackgroundResource", SaadWidgetPrefs.bgDrawableFor(glass));
    }
    protected void setThumb(Context ctx, RemoteViews v, int viewId, String path, int fallbackDrawable) {
        setThumbSized(ctx, v, viewId, path, fallbackDrawable, 120, 164);
    }
    protected void setThumbSized(Context ctx, RemoteViews v, int viewId, String path,
            int fallbackDrawable, int maxW, int maxH) {
        Bitmap bmp = SaadWidgetDataStore.thumbBitmap(ctx, path, maxW, maxH);
        if (bmp != null) v.setImageViewBitmap(viewId, bmp);
        else v.setImageViewResource(viewId, fallbackDrawable);
    }
    protected void setOptionalCover(Context ctx, RemoteViews v, int viewId, boolean showCover,
            String path, int fallbackDrawable, int maxW, int maxH) {
        if (!showCover) {
            v.setViewVisibility(viewId, View.GONE);
            return;
        }
        v.setViewVisibility(viewId, View.VISIBLE);
        setThumbSized(ctx, v, viewId, path, fallbackDrawable, maxW, maxH);
    }
    protected String fmtTime(long ms) {
        long s = Math.max(0, ms / 1000);
        return String.format(Locale.US, "%d:%02d", s / 60, s % 60);
    }
    public RemoteViews buildResponsive(Context ctx, AppWidgetManager mgr,
            int appWidgetId, JSONObject snap, Bundle opts) {
        if (Build.VERSION.SDK_INT >= 31) {
            Map<SizeF, RemoteViews> views = new HashMap<>();
            views.put(new SizeF(180f, 44f), buildForSize(ctx, snap, appWidgetId, SIZE_SLIM));
            views.put(new SizeF(180f, 88f), buildForSize(ctx, snap, appWidgetId, SIZE_MEDIUM));
            views.put(new SizeF(180f, 172f), buildForSize(ctx, snap, appWidgetId, SIZE_LARGE));
            return new RemoteViews(views);
        }
        return buildForSize(ctx, snap, appWidgetId, selectSizeBucket(opts));
    }
    @Override public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        JSONObject snap = SaadWidgetDataStore.snapshot(ctx);
        for (int id : ids) {
            Bundle opts = null;
            try { opts = mgr.getAppWidgetOptions(id); } catch (Exception ignored) {}
            mgr.updateAppWidget(id, buildResponsive(ctx, mgr, id, snap, opts));
        }
    }
    @Override public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr,
            int appWidgetId, Bundle newOptions) {
        super.onAppWidgetOptionsChanged(ctx, mgr, appWidgetId, newOptions);
        JSONObject snap = SaadWidgetDataStore.snapshot(ctx);
        mgr.updateAppWidget(appWidgetId, buildResponsive(ctx, mgr, appWidgetId, snap, newOptions));
    }
    @Override public void onDeleted(Context ctx, int[] appWidgetIds) {
        super.onDeleted(ctx, appWidgetIds);
        SaadWidgetPrefs.deleteAll(ctx, appWidgetIds);
    }
    protected abstract RemoteViews buildForSize(Context ctx, JSONObject snap, int appWidgetId, int sizeBucket);
}
`;
  fs.writeFileSync(path.join(dir, "SaadWidgetBase.java"), baseOnly, "utf8");

  const reading = `package com.safaqatkitabiya.saad.widgets;

import android.content.Context;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;

import com.safaqatkitabiya.saad.R;

import org.json.JSONArray;
import org.json.JSONObject;

public class SaadContinueReadingWidgetProvider extends SaadWidgetBase {
    private static final int PI_BASE = 100000;
    private static final int[] ROW_IDS = {
        R.id.widget_row_0, R.id.widget_row_1, R.id.widget_row_2, R.id.widget_row_3
    };
    private static final int[] DIV_IDS = {
        0, R.id.widget_div_1, R.id.widget_div_2, R.id.widget_div_3
    };
    private static final int[] COVER_IDS = {
        R.id.widget_row_cover_0, R.id.widget_row_cover_1, R.id.widget_row_cover_2, R.id.widget_row_cover_3
    };
    private static final int[] TITLE_IDS = {
        R.id.widget_row_title_0, R.id.widget_row_title_1, R.id.widget_row_title_2, R.id.widget_row_title_3
    };
    private static final int[] AUTHOR_IDS = {
        R.id.widget_row_author_0, R.id.widget_row_author_1, R.id.widget_row_author_2, R.id.widget_row_author_3
    };
    private static final int[] PROG_IDS = {
        R.id.widget_row_progress_0, R.id.widget_row_progress_1, R.id.widget_row_progress_2, R.id.widget_row_progress_3
    };
    private static final int[] PCT_IDS = {
        R.id.widget_row_pct_0, R.id.widget_row_pct_1, R.id.widget_row_pct_2, R.id.widget_row_pct_3
    };

    private static String bookUri(JSONObject book) {
        return "saad://continue-reading?id=" + Uri.encode(book.optString("bookId"))
            + "&origin=" + Uri.encode(book.optString("origin", "safaqat_cloud"));
    }
    private static JSONObject primaryBook(JSONObject snap) {
        JSONObject book = snap.optJSONObject("continueReading");
        if (book != null && !book.optString("bookId").isEmpty()) return book;
        JSONArray list = snap.optJSONArray("continueReadingList");
        if (list != null && list.length() > 0) {
            JSONObject first = list.optJSONObject(0);
            if (first != null && !first.optString("bookId").isEmpty()) return first;
        }
        return null;
    }
    private static JSONArray effectiveList(JSONObject snap) {
        JSONArray out = new JSONArray();
        JSONArray raw = snap.optJSONArray("continueReadingList");
        if (raw != null) {
            for (int i = 0; i < raw.length() && out.length() < 4; i++) {
                JSONObject item = raw.optJSONObject(i);
                if (item != null && !item.optString("bookId").isEmpty()
                        && !item.optString("title").isEmpty()) {
                    out.put(item);
                }
            }
        }
        if (out.length() == 0) {
            JSONObject single = snap.optJSONObject("continueReading");
            if (single != null && !single.optString("bookId").isEmpty()
                    && !single.optString("title").isEmpty()) {
                out.put(single);
            }
        }
        return out;
    }
    @Override protected RemoteViews buildForSize(Context ctx, JSONObject snap, int appWidgetId, int sizeBucket) {
        boolean showCover = SaadWidgetPrefs.getShowCover(ctx, appWidgetId);
        if (sizeBucket == SIZE_SLIM) return buildSlim(ctx, snap, appWidgetId, showCover);
        if (sizeBucket == SIZE_LARGE) {
            String mode = SaadWidgetPrefs.getReadingMode(ctx, appWidgetId);
            return buildLarge(ctx, snap, appWidgetId, showCover, mode);
        }
        return buildMedium(ctx, snap, appWidgetId, showCover);
    }
    private RemoteViews buildSlim(Context ctx, JSONObject snap, int appWidgetId, boolean showCover) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_continue_reading_slim);
        applyGlass(ctx, v, appWidgetId);
        JSONObject book = primaryBook(snap);
        if (book == null) {
            v.setTextViewText(R.id.widget_title, ctx.getString(R.string.saad_widget_reading_empty));
            v.setProgressBar(R.id.widget_progress, 100, 0, false);
            v.setTextViewText(R.id.widget_percent, "");
            v.setViewVisibility(R.id.widget_action, View.GONE);
            setOptionalCover(ctx, v, R.id.widget_cover, showCover, "", R.drawable.ic_widget_book, 64, 88);
            v.setOnClickPendingIntent(R.id.widget_root,
                openApp(ctx, "saad://library", widgetRequestCode(PI_BASE, appWidgetId, 0)));
            return v;
        }
        int pct = (int) Math.max(0, Math.min(100, book.optLong("progressPercent", 0)));
        v.setTextViewText(R.id.widget_title, book.optString("title"));
        v.setProgressBar(R.id.widget_progress, 100, pct, false);
        v.setTextViewText(R.id.widget_percent, pct + "%");
        v.setViewVisibility(R.id.widget_action, View.VISIBLE);
        setOptionalCover(ctx, v, R.id.widget_cover, showCover,
            book.optString("coverThumbPath"), R.drawable.ic_widget_book, 64, 88);
        String uri = bookUri(book);
        v.setOnClickPendingIntent(R.id.widget_root,
            openApp(ctx, uri, widgetRequestCode(PI_BASE, appWidgetId, 1)));
        v.setOnClickPendingIntent(R.id.widget_action,
            openApp(ctx, uri, widgetRequestCode(PI_BASE, appWidgetId, 2)));
        return v;
    }
    private RemoteViews buildMedium(Context ctx, JSONObject snap, int appWidgetId, boolean showCover) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_continue_reading);
        applyGlass(ctx, v, appWidgetId);
        JSONObject book = primaryBook(snap);
        if (book == null) {
            v.setTextViewText(R.id.widget_title, ctx.getString(R.string.saad_widget_reading_empty));
            v.setTextViewText(R.id.widget_subtitle, "");
            v.setProgressBar(R.id.widget_progress, 100, 0, false);
            v.setTextViewText(R.id.widget_percent, "");
            setOptionalCover(ctx, v, R.id.widget_cover, showCover, "", R.drawable.ic_widget_book, 96, 128);
            v.setViewVisibility(R.id.widget_action, View.GONE);
            v.setOnClickPendingIntent(R.id.widget_root,
                openApp(ctx, "saad://library", widgetRequestCode(PI_BASE, appWidgetId, 0)));
            return v;
        }
        v.setViewVisibility(R.id.widget_action, View.VISIBLE);
        v.setTextViewText(R.id.widget_title, book.optString("title"));
        v.setTextViewText(R.id.widget_subtitle, book.optString("author"));
        int pct = (int) Math.max(0, Math.min(100, book.optLong("progressPercent", 0)));
        v.setProgressBar(R.id.widget_progress, 100, pct, false);
        String page = book.optLong("currentPage", 0) > 0
            ? " · " + book.optLong("currentPage") : "";
        v.setTextViewText(R.id.widget_percent, pct + "%" + page);
        setOptionalCover(ctx, v, R.id.widget_cover, showCover,
            book.optString("coverThumbPath"), R.drawable.ic_widget_book, 96, 128);
        String uri = bookUri(book);
        v.setOnClickPendingIntent(R.id.widget_root,
            openApp(ctx, uri, widgetRequestCode(PI_BASE, appWidgetId, 1)));
        v.setOnClickPendingIntent(R.id.widget_action,
            openApp(ctx, uri, widgetRequestCode(PI_BASE, appWidgetId, 2)));
        return v;
    }
    private RemoteViews buildLarge(Context ctx, JSONObject snap, int appWidgetId,
            boolean showCover, String mode) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_continue_reading_large);
        applyGlass(ctx, v, appWidgetId);
        if (SaadWidgetPrefs.READING_SINGLE.equals(mode)) {
            JSONObject book = primaryBook(snap);
            v.setViewVisibility(R.id.widget_list_wrap, View.GONE);
            if (book == null) {
                v.setViewVisibility(R.id.widget_hero_wrap, View.GONE);
                v.setViewVisibility(R.id.widget_empty_wrap, View.VISIBLE);
                v.setOnClickPendingIntent(R.id.widget_root,
                    openApp(ctx, "saad://library", widgetRequestCode(PI_BASE, appWidgetId, 0)));
                v.setOnClickPendingIntent(R.id.widget_empty_action,
                    openApp(ctx, "saad://library", widgetRequestCode(PI_BASE, appWidgetId, 3)));
                return v;
            }
            v.setViewVisibility(R.id.widget_empty_wrap, View.GONE);
            v.setViewVisibility(R.id.widget_hero_wrap, View.VISIBLE);
            v.setTextViewText(R.id.widget_title, book.optString("title"));
            v.setTextViewText(R.id.widget_subtitle, book.optString("author"));
            int pct = (int) Math.max(0, Math.min(100, book.optLong("progressPercent", 0)));
            v.setProgressBar(R.id.widget_progress, 100, pct, false);
            long cur = book.optLong("currentPage", 0), tot = book.optLong("totalPages", 0);
            String detail = pct + "%" + (cur > 0 ? (tot > 0 ? " · " + cur + " / " + tot : " · " + cur) : "");
            v.setTextViewText(R.id.widget_percent, detail);
            setOptionalCover(ctx, v, R.id.widget_cover, showCover,
                book.optString("coverThumbPath"), R.drawable.ic_widget_book, 120, 164);
            String uri = bookUri(book);
            v.setOnClickPendingIntent(R.id.widget_root,
                openApp(ctx, uri, widgetRequestCode(PI_BASE, appWidgetId, 1)));
            v.setOnClickPendingIntent(R.id.widget_action,
                openApp(ctx, uri, widgetRequestCode(PI_BASE, appWidgetId, 2)));
            return v;
        }
        // List mode: up to 4 recent in-progress books, each row opens its own book.
        JSONArray list = effectiveList(snap);
        v.setViewVisibility(R.id.widget_hero_wrap, View.GONE);
        if (list.length() == 0) {
            v.setViewVisibility(R.id.widget_list_wrap, View.GONE);
            v.setViewVisibility(R.id.widget_empty_wrap, View.VISIBLE);
            v.setOnClickPendingIntent(R.id.widget_root,
                openApp(ctx, "saad://library", widgetRequestCode(PI_BASE, appWidgetId, 0)));
            v.setOnClickPendingIntent(R.id.widget_empty_action,
                openApp(ctx, "saad://library", widgetRequestCode(PI_BASE, appWidgetId, 3)));
            return v;
        }
        v.setViewVisibility(R.id.widget_empty_wrap, View.GONE);
        v.setViewVisibility(R.id.widget_list_wrap, View.VISIBLE);
        v.setTextViewText(R.id.widget_list_count, String.valueOf(list.length()));
        v.setOnClickPendingIntent(R.id.widget_root,
            openApp(ctx, "saad://library", widgetRequestCode(PI_BASE, appWidgetId, 4)));
        for (int i = 0; i < 4; i++) {
            if (i < list.length()) {
                JSONObject item = list.optJSONObject(i);
                v.setViewVisibility(ROW_IDS[i], View.VISIBLE);
                if (i > 0) v.setViewVisibility(DIV_IDS[i], View.VISIBLE);
                v.setTextViewText(TITLE_IDS[i], item.optString("title"));
                String author = item.optString("author");
                if (author.isEmpty()) {
                    v.setViewVisibility(AUTHOR_IDS[i], View.GONE);
                } else {
                    v.setViewVisibility(AUTHOR_IDS[i], View.VISIBLE);
                    v.setTextViewText(AUTHOR_IDS[i], author);
                }
                int pct = (int) Math.max(0, Math.min(100, item.optLong("progressPercent", 0)));
                v.setProgressBar(PROG_IDS[i], 100, pct, false);
                v.setTextViewText(PCT_IDS[i], pct + "%");
                setOptionalCover(ctx, v, COVER_IDS[i], showCover,
                    item.optString("coverThumbPath"), R.drawable.ic_widget_book, 64, 88);
                v.setOnClickPendingIntent(ROW_IDS[i],
                    openApp(ctx, bookUri(item), widgetRequestCode(PI_BASE, appWidgetId, 8 + i)));
            } else {
                v.setViewVisibility(ROW_IDS[i], View.GONE);
                if (i > 0) v.setViewVisibility(DIV_IDS[i], View.GONE);
            }
        }
        return v;
    }
}
`;
  fs.writeFileSync(path.join(dir, "SaadContinueReadingWidgetProvider.java"), reading, "utf8");

  const podcast = `package com.safaqatkitabiya.saad.widgets;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;

import androidx.core.content.ContextCompat;

import com.safaqatkitabiya.saad.R;

import org.json.JSONObject;

public class SaadPodcastWidgetProvider extends SaadWidgetBase {
    private static final int PI_BASE = 200000;
    private static final int ART_TITLE_COLOR = 0xFFFFF8F4;
    private static final int ART_MUTED_COLOR = 0xFFEFE0DA;

    private PendingIntent action(Context ctx, String act, int code) {
        Intent i = new Intent(ctx, SaadWidgetActionReceiver.class).setAction(act);
        return PendingIntent.getBroadcast(ctx, code, i,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    /* Single-size build (no API 31+ SizeF map): the map shipped three
       artwork bitmaps + three covers in one parcel and One UI could
       reject/blank the whole update, leaving a dark empty card.
       Resize still rebuilds via onAppWidgetOptionsChanged. Any failure
       falls back to a plain visible player, never a blank widget. */
    @Override public RemoteViews buildResponsive(Context ctx, AppWidgetManager mgr,
            int appWidgetId, JSONObject snap, Bundle opts) {
        try {
            return buildForSize(ctx, snap, appWidgetId, selectSizeBucket(opts));
        } catch (Exception e) {
            RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_podcast);
            try {
                applyGlass(ctx, v, appWidgetId);
                v.setViewVisibility(R.id.widget_art_bg, View.GONE);
                v.setViewVisibility(R.id.widget_art_scrim, View.GONE);
                v.setViewVisibility(R.id.widget_content, View.VISIBLE);
                v.setViewVisibility(R.id.widget_cover, View.VISIBLE);
                v.setViewVisibility(R.id.widget_controls, View.VISIBLE);
                v.setTextViewText(R.id.widget_title,
                    ctx.getString(R.string.saad_widget_podcast_empty));
                v.setTextViewText(R.id.widget_subtitle,
                    ctx.getString(R.string.saad_widget_podcast_name));
                v.setImageViewResource(R.id.widget_toggle, R.drawable.ic_widget_play);
                v.setOnClickPendingIntent(R.id.widget_root, openApp(ctx, "saad://podcast",
                    widgetRequestCode(PI_BASE, appWidgetId, 0)));
                v.setOnClickPendingIntent(R.id.widget_rewind,
                    action(ctx, SaadWidgetActionReceiver.ACTION_REWIND,
                        widgetRequestCode(PI_BASE, appWidgetId, 2)));
                v.setOnClickPendingIntent(R.id.widget_toggle,
                    action(ctx, SaadWidgetActionReceiver.ACTION_TOGGLE,
                        widgetRequestCode(PI_BASE, appWidgetId, 3)));
                v.setOnClickPendingIntent(R.id.widget_forward,
                    action(ctx, SaadWidgetActionReceiver.ACTION_FORWARD,
                        widgetRequestCode(PI_BASE, appWidgetId, 4)));
            } catch (Exception ignored) {}
            return v;
        }
    }
    @Override protected RemoteViews buildForSize(Context ctx, JSONObject snap, int appWidgetId, int sizeBucket) {
        boolean showCover = SaadWidgetPrefs.getShowCover(ctx, appWidgetId);
        // All podcast controls always: never hidden by an old config choice.
        boolean showControls = true;
        boolean wantArtworkBg = SaadWidgetPrefs.getArtworkBg(ctx, appWidgetId);
        int layoutRes = sizeBucket == SIZE_SLIM ? R.layout.widget_podcast_slim
            : sizeBucket == SIZE_LARGE ? R.layout.widget_podcast_large
            : R.layout.widget_podcast;
        int thumbMax = sizeBucket == SIZE_SLIM ? 64 : sizeBucket == SIZE_LARGE ? 120 : 96;
        RemoteViews v = new RemoteViews(ctx.getPackageName(), layoutRes);
        applyGlass(ctx, v, appWidgetId);
        v.setViewVisibility(R.id.widget_content, View.VISIBLE);
        JSONObject ep = snap.optJSONObject("podcast");
        boolean hasEp = ep != null && !ep.optString("episodeId").isEmpty();
        boolean playing = hasEp && ep.optBoolean("isPlaying", false);
        long pos = hasEp ? Math.max(0, ep.optLong("positionMs", 0)) : 0;
        long dur = hasEp ? Math.max(0, ep.optLong("durationMs", 0)) : 0;
        int pct = dur > 0 ? (int) Math.min(100, pos * 100 / dur) : 0;
        String thumbPath = hasEp ? ep.optString("coverThumbPath") : "";

        // Artwork background mode: episode cover fills the card behind a dark
        // Garnet-tinted scrim. Falls back cleanly to user's glass style if off
        // or when no episode artwork bitmap is available locally.
        Bitmap artBg = null;
        if (wantArtworkBg && hasEp && !thumbPath.isEmpty()) {
            if (sizeBucket == SIZE_SLIM) {
                artBg = SaadWidgetDataStore.roundedBgBitmap(ctx, thumbPath, 160, 46, 18f);
            } else if (sizeBucket == SIZE_LARGE) {
                artBg = SaadWidgetDataStore.roundedBgBitmap(ctx, thumbPath, 160, 112, 16f);
            } else {
                artBg = SaadWidgetDataStore.roundedBgBitmap(ctx, thumbPath, 160, 88, 18f);
            }
        }
        boolean useArtBg = artBg != null;
        if (useArtBg) {
            v.setInt(R.id.widget_root, "setBackgroundResource", 0);
            v.setViewVisibility(R.id.widget_art_bg, View.VISIBLE);
            v.setViewVisibility(R.id.widget_art_scrim, View.VISIBLE);
            v.setImageViewBitmap(R.id.widget_art_bg, artBg);
            v.setTextColor(R.id.widget_title, ART_TITLE_COLOR);
            v.setInt(R.id.widget_progress_shell, "setBackgroundResource", R.drawable.widget_track_art_bg);
            v.setInt(R.id.widget_rewind, "setBackgroundResource", R.drawable.widget_ctrl_art_bg);
            v.setInt(R.id.widget_forward, "setBackgroundResource", R.drawable.widget_ctrl_art_bg);
            v.setInt(R.id.widget_rewind, "setColorFilter", ART_TITLE_COLOR);
            v.setInt(R.id.widget_forward, "setColorFilter", ART_TITLE_COLOR);
            if (sizeBucket == SIZE_LARGE) {
                v.setTextColor(R.id.widget_subtitle, ART_MUTED_COLOR);
                v.setTextColor(R.id.widget_time_pos, ART_MUTED_COLOR);
                v.setTextColor(R.id.widget_time_dur, ART_MUTED_COLOR);
                v.setTextColor(R.id.widget_status, ART_TITLE_COLOR);
                v.setInt(R.id.widget_status, "setBackgroundResource", R.drawable.widget_pill_art_bg);
                v.setTextColor(R.id.widget_rewind_label, ART_MUTED_COLOR);
                v.setTextColor(R.id.widget_forward_label, ART_MUTED_COLOR);
            } else if (sizeBucket == SIZE_SLIM) {
                v.setTextColor(R.id.widget_percent, ART_MUTED_COLOR);
            } else {
                v.setTextColor(R.id.widget_subtitle, ART_MUTED_COLOR);
                v.setTextColor(R.id.widget_percent, ART_MUTED_COLOR);
                v.setTextColor(R.id.widget_rewind_label, ART_MUTED_COLOR);
                v.setTextColor(R.id.widget_forward_label, ART_MUTED_COLOR);
            }
        } else {
            v.setViewVisibility(R.id.widget_art_bg, View.GONE);
            v.setViewVisibility(R.id.widget_art_scrim, View.GONE);
            int textColor = ContextCompat.getColor(ctx, R.color.widget_text);
            int mutedColor = ContextCompat.getColor(ctx, R.color.widget_muted);
            int accentColor = ContextCompat.getColor(ctx, R.color.widget_accent);
            v.setTextColor(R.id.widget_title, textColor);
            v.setInt(R.id.widget_progress_shell, "setBackgroundResource", 0);
            v.setInt(R.id.widget_rewind, "setBackgroundResource", R.drawable.widget_ctrl_bg);
            v.setInt(R.id.widget_forward, "setBackgroundResource", R.drawable.widget_ctrl_bg);
            v.setInt(R.id.widget_rewind, "setColorFilter", textColor);
            v.setInt(R.id.widget_forward, "setColorFilter", textColor);
            if (sizeBucket == SIZE_LARGE) {
                v.setTextColor(R.id.widget_subtitle, mutedColor);
                v.setTextColor(R.id.widget_time_pos, mutedColor);
                v.setTextColor(R.id.widget_time_dur, mutedColor);
                v.setTextColor(R.id.widget_status, accentColor);
                v.setInt(R.id.widget_status, "setBackgroundResource", R.drawable.widget_pill_accent_bg);
                v.setTextColor(R.id.widget_rewind_label, mutedColor);
                v.setTextColor(R.id.widget_forward_label, mutedColor);
            } else if (sizeBucket == SIZE_SLIM) {
                v.setTextColor(R.id.widget_percent, mutedColor);
            } else {
                v.setTextColor(R.id.widget_subtitle, mutedColor);
                v.setTextColor(R.id.widget_percent, mutedColor);
                v.setTextColor(R.id.widget_rewind_label, mutedColor);
                v.setTextColor(R.id.widget_forward_label, mutedColor);
            }
        }

        if (!hasEp) {
            v.setTextViewText(R.id.widget_title, ctx.getString(R.string.saad_widget_podcast_empty));
            if (sizeBucket != SIZE_SLIM) v.setTextViewText(R.id.widget_subtitle, "");
            if (sizeBucket == SIZE_LARGE) {
                v.setTextViewText(R.id.widget_time_pos, "0:00");
                v.setTextViewText(R.id.widget_time_dur, "0:00");
                v.setTextViewText(R.id.widget_status, ctx.getString(R.string.saad_widget_podcast_name));
            } else {
                v.setTextViewText(R.id.widget_percent, "");
            }
            v.setProgressBar(R.id.widget_progress, 100, 0, false);
            setOptionalCover(ctx, v, R.id.widget_cover, showCover, "",
                R.drawable.ic_widget_podcast, thumbMax, thumbMax);
            PendingIntent openPodcast = openApp(ctx, "saad://podcast",
                widgetRequestCode(PI_BASE, appWidgetId, 0));
            v.setOnClickPendingIntent(R.id.widget_root, openPodcast);
            v.setOnClickPendingIntent(R.id.widget_cover, openPodcast);
            v.setOnClickPendingIntent(R.id.widget_title, openPodcast);
        } else {
            String epTitle = ep.optString("title").trim();
            v.setTextViewText(R.id.widget_title, epTitle.isEmpty()
                ? ctx.getString(R.string.saad_widget_podcast_name) : epTitle);
            if (sizeBucket != SIZE_SLIM) {
                v.setTextViewText(R.id.widget_subtitle, ep.optString("showTitle"));
            }
            v.setProgressBar(R.id.widget_progress, 100, pct, false);
            if (sizeBucket == SIZE_LARGE) {
                v.setTextViewText(R.id.widget_time_pos, fmtTime(pos));
                v.setTextViewText(R.id.widget_time_dur, fmtTime(dur));
                v.setTextViewText(R.id.widget_status,
                    ctx.getString(playing ? R.string.saad_widget_pause : R.string.saad_widget_play));
            } else if (sizeBucket == SIZE_SLIM) {
                v.setTextViewText(R.id.widget_percent, fmtTime(pos));
                v.setViewVisibility(R.id.widget_percent, showControls ? View.GONE : View.VISIBLE);
            } else {
                v.setTextViewText(R.id.widget_percent, fmtTime(pos) + " / " + fmtTime(dur));
            }
            setOptionalCover(ctx, v, R.id.widget_cover, showCover,
                thumbPath, R.drawable.ic_widget_podcast, thumbMax, thumbMax);
            String epUri = "saad://continue-podcast?id=" + Uri.encode(ep.optString("episodeId"));
            PendingIntent openEp = openApp(ctx, epUri, widgetRequestCode(PI_BASE, appWidgetId, 1));
            v.setOnClickPendingIntent(R.id.widget_root, openEp);
            v.setOnClickPendingIntent(R.id.widget_cover, openEp);
            v.setOnClickPendingIntent(R.id.widget_title, openEp);
        }
        if (showControls) {
            v.setViewVisibility(R.id.widget_controls, View.VISIBLE);
            v.setImageViewResource(R.id.widget_toggle,
                playing ? R.drawable.ic_widget_pause : R.drawable.ic_widget_play);
            v.setContentDescription(R.id.widget_toggle,
                ctx.getString(playing ? R.string.saad_widget_pause : R.string.saad_widget_play));
            v.setOnClickPendingIntent(R.id.widget_rewind,
                action(ctx, SaadWidgetActionReceiver.ACTION_REWIND,
                    widgetRequestCode(PI_BASE, appWidgetId, 2)));
            v.setOnClickPendingIntent(R.id.widget_toggle,
                action(ctx, SaadWidgetActionReceiver.ACTION_TOGGLE,
                    widgetRequestCode(PI_BASE, appWidgetId, 3)));
            v.setOnClickPendingIntent(R.id.widget_forward,
                action(ctx, SaadWidgetActionReceiver.ACTION_FORWARD,
                    widgetRequestCode(PI_BASE, appWidgetId, 4)));
            if (sizeBucket != SIZE_SLIM) {
                v.setOnClickPendingIntent(R.id.widget_rewind_label,
                    action(ctx, SaadWidgetActionReceiver.ACTION_REWIND,
                        widgetRequestCode(PI_BASE, appWidgetId, 5)));
                v.setOnClickPendingIntent(R.id.widget_forward_label,
                    action(ctx, SaadWidgetActionReceiver.ACTION_FORWARD,
                        widgetRequestCode(PI_BASE, appWidgetId, 6)));
            }
        } else {
            v.setViewVisibility(R.id.widget_controls, View.GONE);
        }
        return v;
    }
}
`;
  fs.writeFileSync(path.join(dir, "SaadPodcastWidgetProvider.java"), podcast, "utf8");

  const stats = `package com.safaqatkitabiya.saad.widgets;

import android.content.Context;
import android.view.View;
import android.widget.RemoteViews;

import com.safaqatkitabiya.saad.R;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public class SaadStatsWidgetProvider extends SaadWidgetBase {
    private static final int PI_BASE = 300000;
    private static final int[] BAR_IDS = {
        R.id.widget_bar_0, R.id.widget_bar_1, R.id.widget_bar_2, R.id.widget_bar_3,
        R.id.widget_bar_4, R.id.widget_bar_5, R.id.widget_bar_6
    };
    private static final int[] DOT_IDS = {
        R.id.widget_dot_0, R.id.widget_dot_1, R.id.widget_dot_2, R.id.widget_dot_3,
        R.id.widget_dot_4, R.id.widget_dot_5, R.id.widget_dot_6
    };
    private static final int[] DAY_IDS = {
        R.id.widget_day_0, R.id.widget_day_1, R.id.widget_day_2, R.id.widget_day_3,
        R.id.widget_day_4, R.id.widget_day_5, R.id.widget_day_6
    };

    private static String shortDayLabel(String isoDate) {
        if (isoDate == null || isoDate.length() < 10) return "";
        try {
            SimpleDateFormat in = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
            Date d = in.parse(isoDate.substring(0, 10));
            if (d == null) return isoDate.substring(8, 10);
            SimpleDateFormat out = new SimpleDateFormat("EEE", Locale.getDefault());
            String s = out.format(d);
            return s.length() > 3 ? s.substring(0, 3) : s;
        } catch (Exception e) {
            return isoDate.substring(8, 10);
        }
    }
    private static String weekDots(JSONArray last7) {
        StringBuilder dots = new StringBuilder();
        for (int i = 0; i < 7; i++) {
            JSONObject d = last7 != null && i < last7.length() ? last7.optJSONObject(i) : null;
            boolean met = d != null && d.optBoolean("goalMet", false);
            boolean active = d != null && d.optLong("totalMinutes", 0) > 0;
            dots.append(met ? "●" : active ? "◐" : "○").append(" ");
        }
        return dots.toString().trim();
    }
    @Override protected RemoteViews buildForSize(Context ctx, JSONObject snap, int appWidgetId, int sizeBucket) {
        String focus = SaadWidgetPrefs.getStatsFocus(ctx, appWidgetId);
        boolean streakMode = SaadWidgetPrefs.STATS_STREAK.equals(focus);
        JSONObject s = snap.optJSONObject("stats");
        if (s == null) s = new JSONObject();

        long total = Math.max(0, s.optLong("totalMinutesToday", 0));
        long goal = Math.max(1, s.optLong("dailyGoalMinutes", 20));
        int goalPct = (int) Math.max(0, Math.min(100, s.optLong("goalPercent", total * 100 / goal)));
        long streak = Math.max(0, s.optLong("currentStreakDays", 0));
        long best = Math.max(streak, s.optLong("bestStreakDays", 0));
        long readingMin = Math.max(0, s.optLong("readingMinutesToday", 0));
        long podcastMin = Math.max(0, s.optLong("podcastMinutesToday", 0));
        long pages = Math.max(0, s.optLong("pagesReadToday", 0));
        JSONArray last7 = s.optJSONArray("last7Days");
        int activeDays = 0;
        for (int i = 0; i < 7; i++) {
            JSONObject d = last7 != null && i < last7.length() ? last7.optJSONObject(i) : null;
            if (d != null && d.optLong("totalMinutes", 0) > 0) activeDays++;
        }
        int barPct = streakMode ? (activeDays * 100 / 7) : goalPct;
        String minUnit = ctx.getString(R.string.saad_widget_min);

        if (sizeBucket == SIZE_SLIM) {
            RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_stats_slim);
            applyGlass(ctx, v, appWidgetId);
            if (streakMode) {
                v.setTextViewText(R.id.widget_streak, streak + " " + ctx.getString(R.string.saad_widget_streak));
                v.setTextViewText(R.id.widget_title,
                    ctx.getString(R.string.saad_widget_best_streak) + " " + best + " · " + activeDays + "/7");
            } else {
                v.setTextViewText(R.id.widget_streak, total + "/" + goal + minUnit);
                v.setTextViewText(R.id.widget_title,
                    ctx.getString(R.string.saad_widget_stats_title) + " · " + goalPct + "%");
            }
            v.setProgressBar(R.id.widget_progress, 100, barPct, false);
            v.setTextViewText(R.id.widget_week, weekDots(last7));
            v.setOnClickPendingIntent(R.id.widget_root,
                openApp(ctx, "saad://stats", widgetRequestCode(PI_BASE, appWidgetId, 0)));
            return v;
        }
        if (sizeBucket == SIZE_LARGE) {
            RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_stats_large);
            applyGlass(ctx, v, appWidgetId);
            v.setTextViewText(R.id.widget_title,
                ctx.getString(streakMode ? R.string.saad_widget_cfg_streak : R.string.saad_widget_stats_title));
            v.setTextViewText(R.id.widget_streak,
                streak + " " + ctx.getString(R.string.saad_widget_streak));
            if (streakMode) {
                v.setTextViewText(R.id.widget_hero_value, String.valueOf(streak));
                v.setTextViewText(R.id.widget_hero_meta,
                    ctx.getString(R.string.saad_widget_best_streak) + ": " + best + " · " + activeDays + "/7");
            } else {
                v.setTextViewText(R.id.widget_hero_value, total + " / " + goal + " " + minUnit);
                v.setTextViewText(R.id.widget_hero_meta, goalPct + "%");
            }
            v.setProgressBar(R.id.widget_progress, 100, barPct, false);
            v.setTextViewText(R.id.widget_reading, String.valueOf(readingMin));
            v.setTextViewText(R.id.widget_podcast, String.valueOf(podcastMin));
            v.setTextViewText(R.id.widget_pages, String.valueOf(pages));

            long maxMin = goal;
            if (last7 != null) {
                for (int i = 0; i < 7 && i < last7.length(); i++) {
                    JSONObject d = last7.optJSONObject(i);
                    if (d != null) maxMin = Math.max(maxMin, d.optLong("totalMinutes", 0));
                }
            }
            boolean hasAnyDay = last7 != null && last7.length() > 0;
            v.setViewVisibility(R.id.widget_bars_row, hasAnyDay ? View.VISIBLE : View.GONE);
            for (int i = 0; i < 7; i++) {
                JSONObject d = last7 != null && i < last7.length() ? last7.optJSONObject(i) : null;
                long dm = d == null ? 0 : Math.max(0, d.optLong("totalMinutes", 0));
                boolean met = d != null && d.optBoolean("goalMet", false);
                int bp = dm <= 0 ? 4 : (int) Math.max(12, Math.min(100, dm * 100 / Math.max(1, maxMin)));
                v.setProgressBar(BAR_IDS[i], 100, bp, false);
                v.setTextViewText(DOT_IDS[i], met ? "●" : dm > 0 ? "◐" : "○");
                v.setTextViewText(DAY_IDS[i], d == null ? "" : shortDayLabel(d.optString("date")));
            }
            v.setOnClickPendingIntent(R.id.widget_root,
                openApp(ctx, "saad://stats", widgetRequestCode(PI_BASE, appWidgetId, 0)));
            return v;
        }
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_stats);
        applyGlass(ctx, v, appWidgetId);
        if (streakMode) {
            v.setTextViewText(R.id.widget_title,
                streak + " " + ctx.getString(R.string.saad_widget_streak));
            v.setTextViewText(R.id.widget_streak,
                ctx.getString(R.string.saad_widget_best_streak) + ": " + best);
            v.setProgressBar(R.id.widget_progress, 100, barPct, false);
            v.setTextViewText(R.id.widget_percent, activeDays + "/7 · " + total + "/" + goal + minUnit);
        } else {
            v.setTextViewText(R.id.widget_title, ctx.getString(R.string.saad_widget_stats_title));
            v.setTextViewText(R.id.widget_streak,
                streak + " " + ctx.getString(R.string.saad_widget_streak));
            v.setProgressBar(R.id.widget_progress, 100, goalPct, false);
            v.setTextViewText(R.id.widget_percent, total + " / " + goal + " · " + goalPct + "%");
        }
        v.setTextViewText(R.id.widget_reading, String.valueOf(readingMin));
        v.setTextViewText(R.id.widget_podcast, String.valueOf(podcastMin));
        v.setTextViewText(R.id.widget_pages, String.valueOf(pages));
        v.setTextViewText(R.id.widget_week, weekDots(last7));
        v.setOnClickPendingIntent(R.id.widget_root,
            openApp(ctx, "saad://stats", widgetRequestCode(PI_BASE, appWidgetId, 0)));
        return v;
    }
}
`;
  fs.writeFileSync(path.join(dir, "SaadStatsWidgetProvider.java"), stats, "utf8");

  const configActivity = `package com.safaqatkitabiya.saad.widgets;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;

import com.safaqatkitabiya.saad.R;

/* Lightweight native widget configuration activity (ضبط).
   Handles all 3 SAAD widgets (reading, podcast, stats) using
   per-appWidgetId preferences and live glass preview. No Compose/Glance. */
public class SaadWidgetConfigActivity extends AppCompatActivity {
    private int appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID;
    private String widgetType = "reading";

    private String glass = SaadWidgetPrefs.GLASS_FROSTED;
    private boolean showCover = true;
    private String readingMode = SaadWidgetPrefs.READING_LIST;
    private String statsFocus = SaadWidgetPrefs.STATS_TODAY;
    private boolean showControls = true;
    private boolean artworkBg = true;

    private LinearLayout previewCard;
    private ImageView previewCover;
    private TextView previewTitle;
    private TextView previewSubtitle;
    private TextView previewExtra;

    private TextView optClear, optFrosted, optSolid;
    private TextView optCoverShow, optCoverHide;
    private TextView optArtBgShow, optArtBgHide;
    private TextView optContentA, optContentB;

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setResult(RESULT_CANCELED);
        Intent intent = getIntent();
        if (intent != null) {
            appWidgetId = intent.getIntExtra(
                AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        }
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish();
            return;
        }
        final Intent resultValue = new Intent()
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        setResult(RESULT_CANCELED, resultValue);

        AppWidgetManager mgr = AppWidgetManager.getInstance(this);
        AppWidgetProviderInfo info = mgr.getAppWidgetInfo(appWidgetId);
        if (info != null && info.provider != null) {
            String cls = info.provider.getClassName();
            if (SaadPodcastWidgetProvider.class.getName().equals(cls)) {
                widgetType = "podcast";
            } else if (SaadStatsWidgetProvider.class.getName().equals(cls)) {
                widgetType = "stats";
            } else {
                widgetType = "reading";
            }
        }

        glass = SaadWidgetPrefs.getGlass(this, appWidgetId);
        showCover = SaadWidgetPrefs.getShowCover(this, appWidgetId);
        readingMode = SaadWidgetPrefs.getReadingMode(this, appWidgetId);
        statsFocus = SaadWidgetPrefs.getStatsFocus(this, appWidgetId);
        showControls = SaadWidgetPrefs.getShowControls(this, appWidgetId);
        artworkBg = SaadWidgetPrefs.getArtworkBg(this, appWidgetId);

        setContentView(R.layout.activity_widget_config);

        TextView nameTv = findViewById(R.id.cfg_widget_name);
        previewCard = findViewById(R.id.cfg_preview_card);
        previewCover = findViewById(R.id.cfg_preview_cover);
        previewTitle = findViewById(R.id.cfg_preview_title);
        previewSubtitle = findViewById(R.id.cfg_preview_subtitle);
        previewExtra = findViewById(R.id.cfg_preview_extra);

        optClear = findViewById(R.id.cfg_glass_clear);
        optFrosted = findViewById(R.id.cfg_glass_frosted);
        optSolid = findViewById(R.id.cfg_glass_solid);

        LinearLayout coverSection = findViewById(R.id.cfg_cover_section);
        optCoverShow = findViewById(R.id.cfg_cover_show);
        optCoverHide = findViewById(R.id.cfg_cover_hide);

        LinearLayout artBgSection = findViewById(R.id.cfg_art_bg_section);
        optArtBgShow = findViewById(R.id.cfg_art_bg_show);
        optArtBgHide = findViewById(R.id.cfg_art_bg_hide);

        TextView contentLabel = findViewById(R.id.cfg_content_label);
        optContentA = findViewById(R.id.cfg_content_a);
        optContentB = findViewById(R.id.cfg_content_b);

        if ("podcast".equals(widgetType)) {
            nameTv.setText(R.string.saad_widget_podcast_name);
            previewCover.setImageResource(R.drawable.ic_widget_podcast);
            previewTitle.setText(R.string.saad_widget_podcast_name);
            previewSubtitle.setText(R.string.saad_widget_sample_subtitle);
            coverSection.setVisibility(View.VISIBLE);
            artBgSection.setVisibility(View.VISIBLE);
            contentLabel.setText(R.string.saad_widget_cfg_podcast_controls);
            optContentA.setText(R.string.saad_widget_cfg_show);
            optContentB.setText(R.string.saad_widget_cfg_hide);
        } else if ("stats".equals(widgetType)) {
            nameTv.setText(R.string.saad_widget_stats_name);
            previewCover.setVisibility(View.GONE);
            previewTitle.setText(R.string.saad_widget_stats_title);
            previewSubtitle.setText(R.string.saad_widget_sample_subtitle);
            coverSection.setVisibility(View.GONE);
            artBgSection.setVisibility(View.GONE);
            contentLabel.setText(R.string.saad_widget_cfg_stats_focus);
            optContentA.setText(R.string.saad_widget_cfg_today);
            optContentB.setText(R.string.saad_widget_cfg_streak);
        } else {
            nameTv.setText(R.string.saad_widget_reading_name);
            previewCover.setImageResource(R.drawable.ic_widget_book);
            previewTitle.setText(R.string.saad_widget_sample_title);
            previewSubtitle.setText(R.string.saad_widget_sample_subtitle);
            coverSection.setVisibility(View.VISIBLE);
            artBgSection.setVisibility(View.GONE);
            contentLabel.setText(R.string.saad_widget_cfg_reading_mode);
            optContentA.setText(R.string.saad_widget_cfg_list);
            optContentB.setText(R.string.saad_widget_cfg_single);
        }

        optClear.setOnClickListener(v -> { glass = SaadWidgetPrefs.GLASS_CLEAR; renderState(); });
        optFrosted.setOnClickListener(v -> { glass = SaadWidgetPrefs.GLASS_FROSTED; renderState(); });
        optSolid.setOnClickListener(v -> { glass = SaadWidgetPrefs.GLASS_SOLID; renderState(); });

        optCoverShow.setOnClickListener(v -> { showCover = true; renderState(); });
        optCoverHide.setOnClickListener(v -> { showCover = false; renderState(); });

        optArtBgShow.setOnClickListener(v -> { artworkBg = true; renderState(); });
        optArtBgHide.setOnClickListener(v -> { artworkBg = false; renderState(); });

        optContentA.setOnClickListener(v -> {
            if ("podcast".equals(widgetType)) showControls = true;
            else if ("stats".equals(widgetType)) statsFocus = SaadWidgetPrefs.STATS_TODAY;
            else readingMode = SaadWidgetPrefs.READING_LIST;
            renderState();
        });
        optContentB.setOnClickListener(v -> {
            if ("podcast".equals(widgetType)) showControls = false;
            else if ("stats".equals(widgetType)) statsFocus = SaadWidgetPrefs.STATS_STREAK;
            else readingMode = SaadWidgetPrefs.READING_SINGLE;
            renderState();
        });

        findViewById(R.id.cfg_btn_cancel).setOnClickListener(v -> {
            setResult(RESULT_CANCELED, resultValue);
            finish();
        });
        findViewById(R.id.cfg_btn_save).setOnClickListener(v -> {
            SaadWidgetPrefs.setGlass(this, appWidgetId, glass);
            if (!"stats".equals(widgetType)) {
                SaadWidgetPrefs.setShowCover(this, appWidgetId, showCover);
            }
            if ("podcast".equals(widgetType)) {
                SaadWidgetPrefs.setShowControls(this, appWidgetId, showControls);
                SaadWidgetPrefs.setArtworkBg(this, appWidgetId, artworkBg);
            } else if ("stats".equals(widgetType)) {
                SaadWidgetPrefs.setStatsFocus(this, appWidgetId, statsFocus);
            } else {
                SaadWidgetPrefs.setReadingMode(this, appWidgetId, readingMode);
            }
            SaadWidgetDataStore.updateWidget(this, appWidgetId);
            setResult(RESULT_OK, resultValue);
            finish();
        });

        renderState();
    }

    private void styleOption(TextView tv, boolean active) {
        tv.setBackgroundResource(active
            ? R.drawable.widget_cfg_option_active_bg
            : R.drawable.widget_cfg_option_bg);
        tv.setTextColor(active
            ? 0xFFFFF8F4
            : ContextCompat.getColor(this, R.color.widget_text));
        tv.setSelected(active);
    }

    private void renderState() {
        styleOption(optClear, SaadWidgetPrefs.GLASS_CLEAR.equals(glass));
        styleOption(optFrosted, SaadWidgetPrefs.GLASS_FROSTED.equals(glass));
        styleOption(optSolid, SaadWidgetPrefs.GLASS_SOLID.equals(glass));
        styleOption(optCoverShow, showCover);
        styleOption(optCoverHide, !showCover);
        styleOption(optArtBgShow, artworkBg);
        styleOption(optArtBgHide, !artworkBg);

        if ("podcast".equals(widgetType)) {
            styleOption(optContentA, showControls);
            styleOption(optContentB, !showControls);
            previewExtra.setText(showControls
                ? R.string.saad_widget_play : R.string.saad_widget_cfg_hide);
        } else if ("stats".equals(widgetType)) {
            boolean today = !SaadWidgetPrefs.STATS_STREAK.equals(statsFocus);
            styleOption(optContentA, today);
            styleOption(optContentB, !today);
            previewExtra.setText(today
                ? R.string.saad_widget_cfg_today : R.string.saad_widget_cfg_streak);
        } else {
            boolean list = !SaadWidgetPrefs.READING_SINGLE.equals(readingMode);
            styleOption(optContentA, list);
            styleOption(optContentB, !list);
            previewExtra.setText(list
                ? R.string.saad_widget_cfg_list : R.string.saad_widget_cfg_single);
        }

        if ("podcast".equals(widgetType) && artworkBg) {
            previewCard.setBackgroundResource(R.drawable.widget_podcast_scrim);
            previewTitle.setTextColor(0xFFFFF8F4);
            previewSubtitle.setTextColor(0xFFEFE0DA);
            previewExtra.setTextColor(0xFFFFF8F4);
            previewExtra.setBackgroundResource(R.drawable.widget_pill_art_bg);
        } else {
            previewCard.setBackgroundResource(SaadWidgetPrefs.bgDrawableFor(glass));
            previewTitle.setTextColor(ContextCompat.getColor(this, R.color.widget_text));
            previewSubtitle.setTextColor(ContextCompat.getColor(this, R.color.widget_muted));
            previewExtra.setTextColor(ContextCompat.getColor(this, R.color.widget_accent));
            previewExtra.setBackgroundResource(R.drawable.widget_pill_accent_bg);
        }
        if ("stats".equals(widgetType)) {
            previewCover.setVisibility(View.GONE);
        } else {
            previewCover.setVisibility(showCover ? View.VISIBLE : View.GONE);
        }
    }
}
`;
  fs.writeFileSync(path.join(dir, "SaadWidgetConfigActivity.java"), configActivity, "utf8");

  const receiver = `package com.safaqatkitabiya.saad.widgets;

import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;

import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;

import com.google.common.util.concurrent.ListenableFuture;
import com.google.common.util.concurrent.MoreExecutors;
import com.safaqatkitabiya.saad.MainActivity;
import com.safaqatkitabiya.saad.media.SaadMediaSessionService;
import com.safaqatkitabiya.saad.widgets.SaadWidgetDataStore;

import org.json.JSONObject;

/* Widget podcast buttons talk straight to the Media3 service —
   the app UI never has to open. */
public class SaadWidgetActionReceiver extends BroadcastReceiver {
    public static final String ACTION_REWIND = "com.safaqatkitabiya.saad.WIDGET_REWIND_15";
    public static final String ACTION_TOGGLE = "com.safaqatkitabiya.saad.WIDGET_TOGGLE_PLAY";
    public static final String ACTION_FORWARD = "com.safaqatkitabiya.saad.WIDGET_FORWARD_15";

    /* Load the last episode straight into the in-app Media3 player so
       every widget control works with the app fully closed: streaming
       https, downloaded offline file, snapshot first then auto catalog. */
    private boolean loadLastEpisode(Context ctx, MediaController c, long deltaMs, boolean play) {
        try {
            JSONObject snap = SaadWidgetDataStore.snapshot(ctx);
            JSONObject ep = snap.optJSONObject("podcast");
            String audioUrl = ep == null ? "" : ep.optString("audioUrl", "");
            long pos = ep == null ? 0 : Math.max(0, ep.optLong("positionMs", 0));
            String id = ep == null ? "" : ep.optString("episodeId", "");
            String title = ep == null ? "" : ep.optString("title", "");
            String show = ep == null ? "" : ep.optString("showTitle", "");
            String cover = "";
            if (!audioUrl.startsWith("https://") && !audioUrl.startsWith("file://")) {
                org.json.JSONArray eps = SaadMediaSessionService.loadAutoCatalog(ctx);
                for (int i = 0; i < eps.length(); i++) {
                    JSONObject o = eps.optJSONObject(i);
                    if (o == null) continue;
                    if (!id.isEmpty() && !id.equals(o.optString("id", ""))) continue;
                    String local = o.optString("localFilePath", "");
                    String url = o.optString("audioUrl", "");
                    if (!local.isEmpty()) audioUrl = Uri.fromFile(new java.io.File(local)).toString();
                    else if (url.startsWith("https://")) audioUrl = url;
                    else continue;
                    if (id.isEmpty()) id = o.optString("id", "");
                    if (title.isEmpty()) title = o.optString("title", "");
                    if (show.isEmpty()) show = o.optString("showTitle", "");
                    cover = o.optString("coverUrl", "");
                    if (pos <= 0) pos = Math.max(0, o.optLong("positionMs", 0));
                    break;
                }
            }
            if (!audioUrl.startsWith("https://") && !audioUrl.startsWith("file://")) return false;
            long target = Math.max(0, pos + deltaMs);
            MediaItem item = new MediaItem.Builder()
                .setMediaId(id.isEmpty() ? "ep:widget" : "ep:" + id)
                .setUri(audioUrl)
                .setMediaMetadata(new MediaMetadata.Builder()
                    .setTitle(title).setArtist(show).setAlbumTitle(show)
                    .setArtworkUri(cover.isEmpty() ? null : Uri.parse(cover))
                    .setMediaType(MediaMetadata.MEDIA_TYPE_PODCAST_EPISODE)
                    .build())
                .build();
            c.setMediaItem(item, target);
            c.prepare();
            if (play) c.play(); else c.pause();
            if (ep != null) {
                ep.put("isPlaying", play);
                ep.put("positionMs", target);
                snap.put("podcast", ep);
                SaadWidgetDataStore.saveSnapshot(ctx, snap);
            }
            return true;
        } catch (Exception e) { return false; }
    }
    private void saveState(Context ctx, boolean playing, long pos, long dur) {
        try {
            JSONObject snap = SaadWidgetDataStore.snapshot(ctx);
            JSONObject ep = snap.optJSONObject("podcast");
            if (ep == null) return;
            ep.put("isPlaying", playing);
            if (pos >= 0) ep.put("positionMs", pos);
            if (dur > 0) ep.put("durationMs", dur);
            snap.put("podcast", ep);
            SaadWidgetDataStore.saveSnapshot(ctx, snap);
        } catch (Exception ignored) {}
    }

    @Override public void onReceive(Context ctx, Intent intent) {
        String action = intent == null ? "" : intent.getAction();
        if (action == null) return;
        final PendingResult pending = goAsync();
        try {
            SessionToken token = new SessionToken(ctx,
                new ComponentName(ctx, SaadMediaSessionService.class));
            ListenableFuture<MediaController> future =
                new MediaController.Builder(ctx, token).buildAsync();
            future.addListener(() -> {
                try {
                    MediaController c = future.get();
                    boolean noItem = c.getCurrentMediaItem() == null
                        || c.getPlaybackState() == androidx.media3.common.Player.STATE_IDLE;
                    if (ACTION_TOGGLE.equals(action)) {
                        if (noItem) {
                            if (!loadLastEpisode(ctx, c, 0, true)) {
                                JSONObject snap = SaadWidgetDataStore.snapshot(ctx);
                                JSONObject ep = snap.optJSONObject("podcast");
                                String id = ep == null ? "" : ep.optString("episodeId", "");
                                Intent open = new Intent(ctx, MainActivity.class)
                                    .setAction(Intent.ACTION_VIEW)
                                    .setData(Uri.parse(id.isEmpty() ? "saad://podcast"
                                        : "saad://continue-podcast?id=" + Uri.encode(id)))
                                    .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                                ctx.startActivity(open);
                            }
                        } else if (c.getPlaybackState() == androidx.media3.common.Player.STATE_ENDED) {
                            c.seekTo(0); c.play();
                            saveState(ctx, true, 0, c.getDuration());
                        } else {
                            boolean nextPlaying = !c.isPlaying();
                            if (nextPlaying) c.play(); else c.pause();
                            saveState(ctx, nextPlaying, c.getCurrentPosition(), c.getDuration());
                        }
                    } else if (ACTION_REWIND.equals(action) || ACTION_FORWARD.equals(action)) {
                        long delta = ACTION_REWIND.equals(action) ? -15000L : 15000L;
                        if (noItem) {
                            JSONObject snap = SaadWidgetDataStore.snapshot(ctx);
                            JSONObject ep = snap.optJSONObject("podcast");
                            boolean wasPlaying = ep != null && ep.optBoolean("isPlaying", false);
                            loadLastEpisode(ctx, c, delta, wasPlaying);
                        } else {
                            long dur = c.getDuration();
                            long target = Math.max(0, c.getCurrentPosition() + delta);
                            if (dur > 0) target = Math.min(dur, target);
                            c.seekTo(target);
                            saveState(ctx, c.isPlaying(), target, dur);
                        }
                    }
                } catch (Exception ignored) {
                } finally {
                    try { MediaController.releaseFuture(future); } catch (Exception ignored) {}
                    SaadWidgetDataStore.updateAll(ctx);
                    pending.finish();
                }
            }, MoreExecutors.directExecutor());
        } catch (Exception e) {
            pending.finish();
        }
    }
}
`;
  fs.writeFileSync(path.join(dir, "SaadWidgetActionReceiver.java"), receiver, "utf8");

  // Widget resources: transparent frosted-glass RemoteViews layouts (slim 4x1,
  // medium 4x2, large 4x3/4x4), 3 glass intensities, config sheet, AA light+night.
  const layoutDir = path.join(RES_DIR, "layout"); ensureDir(layoutDir);
  const drawableDir2 = path.join(RES_DIR, "drawable"); ensureDir(drawableDir2);
  const xmlDir2 = path.join(RES_DIR, "xml"); ensureDir(xmlDir2);
  const card = (inner) => `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/widget_root" android:layout_width="match_parent"
    android:layout_height="match_parent" android:orientation="horizontal"
    android:gravity="center_vertical"
    android:paddingStart="12dp" android:paddingEnd="12dp"
    android:paddingTop="8dp" android:paddingBottom="8dp"
    android:background="@drawable/widget_bg">
${inner}
</LinearLayout>
`;
  const coverReading = `    <ImageView android:id="@+id/widget_cover" android:layout_width="50dp"
        android:layout_height="68dp" android:layout_marginEnd="10dp" android:scaleType="centerCrop"
        android:background="@drawable/widget_cover_bg" android:clipToOutline="true"
        android:padding="1dp"
        android:src="@drawable/ic_widget_book" android:contentDescription="@null" />`;
  const coverPodcast = `    <ImageView android:id="@+id/widget_cover" android:layout_width="54dp"
        android:layout_height="54dp" android:layout_marginEnd="10dp" android:scaleType="centerCrop"
        android:background="@drawable/widget_cover_bg" android:clipToOutline="true"
        android:padding="1dp"
        android:src="@drawable/ic_widget_podcast" android:contentDescription="@null" />`;
  const textsCompact = (bottomRow) => `    <LinearLayout android:layout_width="0dp" android:layout_height="wrap_content"
        android:layout_weight="1" android:orientation="vertical">
        <TextView android:id="@+id/widget_title" android:layout_width="match_parent"
            android:layout_height="wrap_content" android:maxLines="1" android:ellipsize="end"
            android:textSize="14sp" android:textStyle="bold" android:textColor="@color/widget_text"
            android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="2" />
        <TextView android:id="@+id/widget_subtitle" android:layout_width="match_parent"
            android:layout_height="wrap_content" android:maxLines="1" android:ellipsize="end"
            android:textSize="11.5sp" android:textColor="@color/widget_muted"
            android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
        <ProgressBar android:id="@+id/widget_progress" style="?android:attr/progressBarStyleHorizontal"
            android:layout_width="match_parent" android:layout_height="5dp"
            android:layout_marginTop="5dp" android:max="100" android:progress="0"
            android:progressDrawable="@drawable/widget_progress_bg" />
${bottomRow}
    </LinearLayout>`;
  const readingRow = `        <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
            android:orientation="horizontal" android:gravity="center_vertical" android:layout_marginTop="5dp">
            <TextView android:id="@+id/widget_percent" android:layout_width="0dp" android:layout_weight="1"
                android:layout_height="wrap_content" android:textSize="11sp" android:maxLines="1"
                android:textColor="@color/widget_muted"
                android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
            <Button android:id="@+id/widget_action" android:layout_width="wrap_content"
                android:layout_height="30dp" android:minHeight="0dp" android:minWidth="0dp"
                android:paddingStart="14dp" android:paddingEnd="14dp"
                android:paddingTop="0dp" android:paddingBottom="0dp"
                android:insetTop="0dp" android:insetBottom="0dp"
                android:textAllCaps="false" android:textSize="11.5sp" android:textStyle="bold"
                android:text="@string/saad_widget_continue"
                android:textColor="#FFF8F4" android:background="@drawable/widget_btn_bg" />
        </LinearLayout>`;
  fs.writeFileSync(path.join(layoutDir, "widget_continue_reading.xml"),
    card(coverReading + textsCompact(readingRow)), "utf8");

  // Slim 4x1 continue-reading row: single elegant strip, zero wasted space.
  fs.writeFileSync(path.join(layoutDir, "widget_continue_reading_slim.xml"), `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/widget_root" android:layout_width="match_parent"
    android:layout_height="match_parent" android:orientation="horizontal"
    android:gravity="center_vertical"
    android:paddingStart="10dp" android:paddingEnd="10dp"
    android:paddingTop="5dp" android:paddingBottom="5dp"
    android:background="@drawable/widget_bg">
    <ImageView android:id="@+id/widget_cover" android:layout_width="28dp"
        android:layout_height="38dp" android:layout_marginEnd="9dp" android:scaleType="centerCrop"
        android:background="@drawable/widget_cover_bg" android:clipToOutline="true"
        android:padding="1dp"
        android:src="@drawable/ic_widget_book" android:contentDescription="@null" />
    <LinearLayout android:layout_width="0dp" android:layout_height="wrap_content"
        android:layout_weight="1" android:orientation="vertical">
        <TextView android:id="@+id/widget_title" android:layout_width="match_parent"
            android:layout_height="wrap_content" android:maxLines="1" android:ellipsize="end"
            android:textSize="12.5sp" android:textStyle="bold" android:textColor="@color/widget_text"
            android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="2" />
        <ProgressBar android:id="@+id/widget_progress" style="?android:attr/progressBarStyleHorizontal"
            android:layout_width="match_parent" android:layout_height="4dp"
            android:layout_marginTop="4dp" android:max="100" android:progress="0"
            android:progressDrawable="@drawable/widget_progress_bg" />
    </LinearLayout>
    <TextView android:id="@+id/widget_percent" android:layout_width="wrap_content"
        android:layout_height="wrap_content" android:layout_marginStart="8dp"
        android:textSize="11sp" android:textStyle="bold" android:maxLines="1"
        android:textColor="@color/widget_accent"
        android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
    <Button android:id="@+id/widget_action" android:layout_width="wrap_content"
        android:layout_height="28dp" android:layout_marginStart="8dp"
        android:minHeight="0dp" android:minWidth="0dp"
        android:paddingStart="11dp" android:paddingEnd="11dp"
        android:paddingTop="0dp" android:paddingBottom="0dp"
        android:insetTop="0dp" android:insetBottom="0dp"
        android:textAllCaps="false" android:textSize="11sp" android:textStyle="bold"
        android:text="@string/saad_widget_continue"
        android:textColor="#FFF8F4" android:background="@drawable/widget_btn_bg" />
</LinearLayout>
`, "utf8");

  // Large 4x3/4x4 continue-reading: multi-novel list (up to 4) or single hero card.
  const readingListRow = (i) => `${i > 0 ? `        <TextView android:id="@+id/widget_div_${i}" android:layout_width="match_parent"
            android:layout_height="1dp" android:background="@color/widget_divider" />` : ""}
        <LinearLayout android:id="@+id/widget_row_${i}" android:layout_width="match_parent"
            android:layout_height="0dp" android:layout_weight="1" android:orientation="horizontal"
            android:gravity="center_vertical" android:paddingTop="3dp" android:paddingBottom="3dp">
            <ImageView android:id="@+id/widget_row_cover_${i}" android:layout_width="28dp"
                android:layout_height="38dp" android:layout_marginEnd="9dp" android:scaleType="centerCrop"
                android:background="@drawable/widget_cover_bg" android:clipToOutline="true"
                android:padding="1dp"
                android:src="@drawable/ic_widget_book" android:contentDescription="@null" />
            <LinearLayout android:layout_width="0dp" android:layout_height="wrap_content"
                android:layout_weight="1" android:orientation="vertical">
                <TextView android:id="@+id/widget_row_title_${i}" android:layout_width="match_parent"
                    android:layout_height="wrap_content" android:maxLines="1" android:ellipsize="end"
                    android:textSize="12sp" android:textStyle="bold" android:textColor="@color/widget_text"
                    android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
                <TextView android:id="@+id/widget_row_author_${i}" android:layout_width="match_parent"
                    android:layout_height="wrap_content" android:maxLines="1" android:ellipsize="end"
                    android:textSize="10sp" android:textColor="@color/widget_muted"
                    android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1" />
                <ProgressBar android:id="@+id/widget_row_progress_${i}" style="?android:attr/progressBarStyleHorizontal"
                    android:layout_width="match_parent" android:layout_height="3.5dp"
                    android:layout_marginTop="2dp" android:max="100" android:progress="0"
                    android:progressDrawable="@drawable/widget_progress_bg" />
            </LinearLayout>
            <TextView android:id="@+id/widget_row_pct_${i}" android:layout_width="wrap_content"
                android:layout_height="wrap_content" android:layout_marginStart="8dp"
                android:textSize="10.5sp" android:textStyle="bold" android:maxLines="1"
                android:textColor="@color/widget_accent"
                android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1" />
        </LinearLayout>`;
  fs.writeFileSync(path.join(layoutDir, "widget_continue_reading_large.xml"), `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/widget_root" android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:paddingStart="12dp" android:paddingEnd="12dp"
    android:paddingTop="10dp" android:paddingBottom="10dp"
    android:background="@drawable/widget_bg">
    <LinearLayout android:id="@+id/widget_list_wrap" android:layout_width="match_parent"
        android:layout_height="match_parent" android:orientation="vertical">
        <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
            android:orientation="horizontal" android:gravity="center_vertical" android:layout_marginBottom="4dp">
            <TextView android:layout_width="0dp" android:layout_weight="1"
                android:layout_height="wrap_content" android:maxLines="1" android:ellipsize="end"
                android:textSize="12.5sp" android:textStyle="bold"
                android:text="@string/saad_widget_reading_name" android:textColor="@color/widget_text"
                android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
            <TextView android:id="@+id/widget_list_count" android:layout_width="wrap_content"
                android:layout_height="wrap_content" android:paddingStart="8dp" android:paddingEnd="8dp"
                android:paddingTop="1dp" android:paddingBottom="1dp"
                android:textSize="10.5sp" android:textStyle="bold"
                android:textColor="@color/widget_accent" android:background="@drawable/widget_pill_accent_bg" />
        </LinearLayout>
${[0, 1, 2, 3].map(readingListRow).join("\n")}
    </LinearLayout>
    <LinearLayout android:id="@+id/widget_hero_wrap" android:layout_width="match_parent"
        android:layout_height="match_parent" android:orientation="vertical"
        android:gravity="center" android:visibility="gone">
        <ImageView android:id="@+id/widget_cover" android:layout_width="70dp"
            android:layout_height="94dp" android:scaleType="centerCrop"
            android:background="@drawable/widget_cover_bg" android:clipToOutline="true"
            android:padding="1dp" android:src="@drawable/ic_widget_book" android:contentDescription="@null" />
        <TextView android:id="@+id/widget_title" android:layout_width="match_parent"
            android:layout_height="wrap_content" android:layout_marginTop="8dp"
            android:gravity="center" android:maxLines="1" android:ellipsize="end"
            android:textSize="15sp" android:textStyle="bold" android:textColor="@color/widget_text"
            android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="2" />
        <TextView android:id="@+id/widget_subtitle" android:layout_width="match_parent"
            android:layout_height="wrap_content" android:gravity="center"
            android:maxLines="1" android:ellipsize="end"
            android:textSize="12sp" android:textColor="@color/widget_muted"
            android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
        <ProgressBar android:id="@+id/widget_progress" style="?android:attr/progressBarStyleHorizontal"
            android:layout_width="match_parent" android:layout_height="6dp"
            android:layout_marginTop="8dp" android:max="100" android:progress="0"
            android:progressDrawable="@drawable/widget_progress_bg" />
        <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
            android:orientation="horizontal" android:gravity="center_vertical" android:layout_marginTop="8dp">
            <TextView android:id="@+id/widget_percent" android:layout_width="0dp" android:layout_weight="1"
                android:layout_height="wrap_content" android:textSize="11.5sp" android:maxLines="1"
                android:textColor="@color/widget_muted"
                android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
            <Button android:id="@+id/widget_action" android:layout_width="wrap_content"
                android:layout_height="34dp" android:minHeight="0dp" android:minWidth="0dp"
                android:paddingStart="18dp" android:paddingEnd="18dp"
                android:paddingTop="0dp" android:paddingBottom="0dp"
                android:insetTop="0dp" android:insetBottom="0dp"
                android:textAllCaps="false" android:textSize="12sp" android:textStyle="bold"
                android:text="@string/saad_widget_continue"
                android:textColor="#FFF8F4" android:background="@drawable/widget_btn_bg" />
        </LinearLayout>
    </LinearLayout>
    <LinearLayout android:id="@+id/widget_empty_wrap" android:layout_width="match_parent"
        android:layout_height="match_parent" android:orientation="vertical"
        android:gravity="center" android:visibility="gone">
        <ImageView android:layout_width="36dp" android:layout_height="36dp"
            android:src="@drawable/ic_widget_book" android:contentDescription="@null" />
        <TextView android:layout_width="match_parent" android:layout_height="wrap_content"
            android:layout_marginTop="8dp" android:gravity="center"
            android:textSize="13sp" android:textStyle="bold"
            android:text="@string/saad_widget_reading_empty" android:textColor="@color/widget_text"
            android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
        <Button android:id="@+id/widget_empty_action" android:layout_width="wrap_content"
            android:layout_height="34dp" android:layout_marginTop="10dp"
            android:minHeight="0dp" android:minWidth="0dp"
            android:paddingStart="18dp" android:paddingEnd="18dp"
            android:paddingTop="0dp" android:paddingBottom="0dp"
            android:insetTop="0dp" android:insetBottom="0dp"
            android:textAllCaps="false" android:textSize="12sp" android:textStyle="bold"
            android:text="@string/saad_widget_continue"
            android:textColor="#FFF8F4" android:background="@drawable/widget_btn_bg" />
    </LinearLayout>
</FrameLayout>
`, "utf8");

  // Medium 4x2 podcast player: rounded slim card with optional full-bleed
  // episode artwork behind dark Garnet scrim + prominent play/pause + -15/+15.
  fs.writeFileSync(path.join(layoutDir, "widget_podcast.xml"), `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/widget_root" android:layout_width="match_parent"
    android:layout_height="match_parent" android:background="@drawable/widget_bg">
    <ImageView android:id="@+id/widget_art_bg" android:layout_width="match_parent"
        android:layout_height="match_parent" android:scaleType="centerCrop"
        android:visibility="gone" android:contentDescription="@null" />
    <View android:id="@+id/widget_art_scrim" android:layout_width="match_parent"
        android:layout_height="match_parent" android:background="@drawable/widget_podcast_scrim"
        android:visibility="gone" />
    <LinearLayout android:layout_width="match_parent" android:layout_height="match_parent"
        android:orientation="horizontal" android:gravity="center_vertical"
        android:id="@+id/widget_content" android:paddingStart="12dp" android:paddingEnd="12dp"
        android:paddingTop="6dp" android:paddingBottom="6dp">
        <ImageView android:id="@+id/widget_cover" android:layout_width="52dp"
            android:layout_height="52dp" android:layout_marginEnd="10dp" android:scaleType="centerCrop"
            android:background="@drawable/widget_cover_bg" android:clipToOutline="true"
            android:padding="1dp"
            android:src="@drawable/ic_widget_podcast" android:contentDescription="@null" />
        <LinearLayout android:layout_width="0dp" android:layout_height="wrap_content"
            android:layout_weight="1" android:orientation="vertical">
            <TextView android:id="@+id/widget_title" android:layout_width="match_parent"
                android:layout_height="wrap_content" android:maxLines="1" android:ellipsize="end"
                android:textSize="13.5sp" android:textStyle="bold" android:textColor="@color/widget_text"
                android:text="@string/saad_widget_podcast_empty"
                android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="2" />
            <TextView android:id="@+id/widget_subtitle" android:layout_width="match_parent"
                android:layout_height="wrap_content" android:maxLines="1" android:ellipsize="end"
                android:textSize="10.5sp" android:text="@string/saad_widget_podcast_name" android:textColor="@color/widget_muted"
                android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
            <FrameLayout android:id="@+id/widget_progress_shell" android:layout_width="match_parent"
                android:layout_height="4.5dp" android:layout_marginTop="4dp">
                <ProgressBar android:id="@+id/widget_progress" style="?android:attr/progressBarStyleHorizontal"
                    android:layout_width="match_parent" android:layout_height="match_parent"
                    android:max="100" android:progress="0"
                    android:progressDrawable="@drawable/widget_progress_bg" />
            </FrameLayout>
            <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
                android:orientation="horizontal" android:gravity="center_vertical" android:layout_marginTop="3dp">
                <TextView android:id="@+id/widget_percent" android:layout_width="0dp" android:layout_weight="1"
                    android:layout_height="wrap_content" android:textSize="10.5sp" android:maxLines="1"
                    android:textDirection="ltr"
                    android:textColor="@color/widget_muted"
                    android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
                <LinearLayout android:id="@+id/widget_controls" android:layout_width="wrap_content"
                    android:layout_height="wrap_content" android:orientation="horizontal" android:gravity="center_vertical">
                    <TextView android:id="@+id/widget_rewind_label" android:layout_width="wrap_content"
                        android:layout_height="wrap_content" android:layout_marginEnd="3dp"
                        android:text="-15" android:textDirection="ltr" android:textSize="9.5sp"
                        android:textStyle="bold" android:textColor="@color/widget_muted" />
                    <ImageButton android:id="@+id/widget_rewind" android:layout_width="30dp" android:layout_height="30dp"
                        android:padding="6dp" android:scaleType="fitCenter"
                        android:src="@drawable/ic_widget_rewind" android:background="@drawable/widget_ctrl_bg"
                        android:contentDescription="@string/saad_podcast_rewind_15" />
                    <ImageButton android:id="@+id/widget_toggle" android:layout_width="36dp" android:layout_height="36dp"
                        android:layout_marginStart="6dp" android:layout_marginEnd="6dp"
                        android:padding="8dp" android:scaleType="fitCenter"
                        android:src="@drawable/ic_widget_play" android:background="@drawable/widget_btn_bg"
                        android:tint="#FFF8F4"
                        android:contentDescription="@string/saad_widget_podcast_name" />
                    <ImageButton android:id="@+id/widget_forward" android:layout_width="30dp" android:layout_height="30dp"
                        android:padding="6dp" android:scaleType="fitCenter"
                        android:src="@drawable/ic_widget_forward" android:background="@drawable/widget_ctrl_bg"
                        android:contentDescription="@string/saad_podcast_forward_15" />
                    <TextView android:id="@+id/widget_forward_label" android:layout_width="wrap_content"
                        android:layout_height="wrap_content" android:layout_marginStart="3dp"
                        android:text="+15" android:textDirection="ltr" android:textSize="9.5sp"
                        android:textStyle="bold" android:textColor="@color/widget_muted" />
                </LinearLayout>
            </LinearLayout>
        </LinearLayout>
    </LinearLayout>
</FrameLayout>
`, "utf8");

  // Slim 4x1 podcast strip with optional full-bleed artwork + Garnet scrim.
  fs.writeFileSync(path.join(layoutDir, "widget_podcast_slim.xml"), `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/widget_root" android:layout_width="match_parent"
    android:layout_height="match_parent" android:background="@drawable/widget_bg">
    <ImageView android:id="@+id/widget_art_bg" android:layout_width="match_parent"
        android:layout_height="match_parent" android:scaleType="centerCrop"
        android:visibility="gone" android:contentDescription="@null" />
    <View android:id="@+id/widget_art_scrim" android:layout_width="match_parent"
        android:layout_height="match_parent" android:background="@drawable/widget_podcast_scrim"
        android:visibility="gone" />
    <LinearLayout android:layout_width="match_parent" android:layout_height="match_parent"
        android:orientation="horizontal" android:gravity="center_vertical"
        android:id="@+id/widget_content" android:paddingStart="10dp" android:paddingEnd="10dp"
        android:paddingTop="4dp" android:paddingBottom="4dp">
        <ImageView android:id="@+id/widget_cover" android:layout_width="34dp"
            android:layout_height="34dp" android:layout_marginEnd="8dp" android:scaleType="centerCrop"
            android:background="@drawable/widget_cover_bg" android:clipToOutline="true"
            android:padding="1dp"
            android:src="@drawable/ic_widget_podcast" android:contentDescription="@null" />
        <LinearLayout android:layout_width="0dp" android:layout_height="wrap_content"
            android:layout_weight="1" android:orientation="vertical">
            <TextView android:id="@+id/widget_title" android:layout_width="match_parent"
                android:layout_height="wrap_content" android:maxLines="1" android:ellipsize="end"
                android:textSize="12.5sp" android:textStyle="bold" android:textColor="@color/widget_text"
                android:text="@string/saad_widget_podcast_empty"
                android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="2" />
            <FrameLayout android:id="@+id/widget_progress_shell" android:layout_width="match_parent"
                android:layout_height="3.5dp" android:layout_marginTop="4dp">
                <ProgressBar android:id="@+id/widget_progress" style="?android:attr/progressBarStyleHorizontal"
                    android:layout_width="match_parent" android:layout_height="match_parent"
                    android:max="100" android:progress="0"
                    android:progressDrawable="@drawable/widget_progress_bg" />
            </FrameLayout>
        </LinearLayout>
        <TextView android:id="@+id/widget_percent" android:layout_width="wrap_content"
            android:layout_height="wrap_content" android:layout_marginStart="8dp"
            android:textSize="10.5sp" android:maxLines="1" android:visibility="gone"
            android:textDirection="ltr"
            android:textColor="@color/widget_muted"
            android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
        <LinearLayout android:id="@+id/widget_controls" android:layout_width="wrap_content"
            android:layout_height="wrap_content" android:layout_marginStart="8dp"
            android:orientation="horizontal" android:gravity="center_vertical">
            <ImageButton android:id="@+id/widget_rewind" android:layout_width="28dp" android:layout_height="28dp"
                android:padding="6dp" android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_rewind" android:background="@drawable/widget_ctrl_bg"
                android:contentDescription="@string/saad_podcast_rewind_15" />
            <ImageButton android:id="@+id/widget_toggle" android:layout_width="34dp" android:layout_height="34dp"
                android:layout_marginStart="4dp" android:layout_marginEnd="4dp"
                android:padding="7dp" android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_play" android:background="@drawable/widget_btn_bg"
                android:tint="#FFF8F4"
                android:contentDescription="@string/saad_widget_podcast_name" />
            <ImageButton android:id="@+id/widget_forward" android:layout_width="28dp" android:layout_height="28dp"
                android:padding="6dp" android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_forward" android:background="@drawable/widget_ctrl_bg"
                android:contentDescription="@string/saad_podcast_forward_15" />
        </LinearLayout>
    </LinearLayout>
</FrameLayout>
`, "utf8");

  // Large 4x3/4x4 podcast card: artwork background + Garnet scrim + generous player controls.
  fs.writeFileSync(path.join(layoutDir, "widget_podcast_large.xml"), `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/widget_root" android:layout_width="match_parent"
    android:layout_height="match_parent" android:background="@drawable/widget_bg">
    <ImageView android:id="@+id/widget_art_bg" android:layout_width="match_parent"
        android:layout_height="match_parent" android:scaleType="centerCrop"
        android:visibility="gone" android:contentDescription="@null" />
    <View android:id="@+id/widget_art_scrim" android:layout_width="match_parent"
        android:layout_height="match_parent" android:background="@drawable/widget_podcast_scrim"
        android:visibility="gone" />
    <LinearLayout android:layout_width="match_parent" android:layout_height="match_parent"
        android:orientation="vertical" android:gravity="center_vertical"
        android:id="@+id/widget_content" android:paddingStart="14dp" android:paddingEnd="14dp"
        android:paddingTop="12dp" android:paddingBottom="12dp">
        <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
            android:orientation="horizontal" android:gravity="center_vertical">
            <ImageView android:id="@+id/widget_cover" android:layout_width="68dp"
                android:layout_height="68dp" android:layout_marginEnd="12dp" android:scaleType="centerCrop"
                android:background="@drawable/widget_cover_bg" android:clipToOutline="true"
                android:padding="1dp"
                android:src="@drawable/ic_widget_podcast" android:contentDescription="@null" />
            <LinearLayout android:layout_width="0dp" android:layout_height="wrap_content"
                android:layout_weight="1" android:orientation="vertical">
                <TextView android:id="@+id/widget_status" android:layout_width="wrap_content"
                    android:layout_height="wrap_content" android:paddingStart="8dp" android:paddingEnd="8dp"
                    android:paddingTop="2dp" android:paddingBottom="2dp"
                    android:textSize="10sp" android:textStyle="bold" android:maxLines="1" android:text="@string/saad_widget_podcast_name"
                    android:textColor="@color/widget_accent" android:background="@drawable/widget_pill_accent_bg" />
                <TextView android:id="@+id/widget_title" android:layout_width="match_parent"
                    android:layout_height="wrap_content" android:layout_marginTop="5dp"
                    android:maxLines="2" android:ellipsize="end"
                    android:textSize="15sp" android:textStyle="bold" android:textColor="@color/widget_text"
                    android:text="@string/saad_widget_podcast_empty"
                android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="2" />
                <TextView android:id="@+id/widget_subtitle" android:layout_width="match_parent"
                    android:layout_height="wrap_content" android:maxLines="1" android:ellipsize="end"
                    android:textSize="11.5sp" android:text="@string/saad_widget_podcast_name" android:textColor="@color/widget_muted"
                    android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
            </LinearLayout>
        </LinearLayout>
        <FrameLayout android:id="@+id/widget_progress_shell" android:layout_width="match_parent"
            android:layout_height="6dp" android:layout_marginTop="12dp">
            <ProgressBar android:id="@+id/widget_progress" style="?android:attr/progressBarStyleHorizontal"
                android:layout_width="match_parent" android:layout_height="match_parent"
                android:max="100" android:progress="0"
                android:progressDrawable="@drawable/widget_progress_bg" />
        </FrameLayout>
        <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
            android:orientation="horizontal" android:layout_marginTop="4dp">
            <TextView android:id="@+id/widget_time_pos" android:layout_width="0dp" android:layout_weight="1"
                android:layout_height="wrap_content" android:textSize="11sp" android:maxLines="1"
                android:textDirection="ltr"
                android:textColor="@color/widget_muted"
                android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
            <TextView android:id="@+id/widget_time_dur" android:layout_width="wrap_content"
                android:layout_height="wrap_content" android:textSize="11sp" android:maxLines="1"
                android:textDirection="ltr"
                android:textColor="@color/widget_muted"
                android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
        </LinearLayout>
        <LinearLayout android:id="@+id/widget_controls" android:layout_width="match_parent"
            android:layout_height="wrap_content" android:layout_marginTop="8dp"
            android:orientation="horizontal" android:gravity="center">
            <LinearLayout android:layout_width="wrap_content" android:layout_height="wrap_content"
                android:orientation="vertical" android:gravity="center_horizontal">
                <ImageButton android:id="@+id/widget_rewind" android:layout_width="40dp" android:layout_height="40dp"
                    android:padding="9dp" android:scaleType="fitCenter"
                    android:src="@drawable/ic_widget_rewind" android:background="@drawable/widget_ctrl_bg"
                    android:contentDescription="@string/saad_podcast_rewind_15" />
                <TextView android:id="@+id/widget_rewind_label" android:layout_width="wrap_content"
                    android:layout_height="wrap_content" android:layout_marginTop="2dp"
                    android:text="-15" android:textDirection="ltr" android:textSize="9.5sp"
                    android:textStyle="bold" android:textColor="@color/widget_muted" />
            </LinearLayout>
            <ImageButton android:id="@+id/widget_toggle" android:layout_width="48dp" android:layout_height="48dp"
                android:layout_marginStart="20dp" android:layout_marginEnd="20dp"
                android:padding="12dp" android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_play" android:background="@drawable/widget_btn_bg"
                android:tint="#FFF8F4"
                android:contentDescription="@string/saad_widget_podcast_name" />
            <LinearLayout android:layout_width="wrap_content" android:layout_height="wrap_content"
                android:orientation="vertical" android:gravity="center_horizontal">
                <ImageButton android:id="@+id/widget_forward" android:layout_width="40dp" android:layout_height="40dp"
                    android:padding="9dp" android:scaleType="fitCenter"
                    android:src="@drawable/ic_widget_forward" android:background="@drawable/widget_ctrl_bg"
                    android:contentDescription="@string/saad_podcast_forward_15" />
                <TextView android:id="@+id/widget_forward_label" android:layout_width="wrap_content"
                    android:layout_height="wrap_content" android:layout_marginTop="2dp"
                    android:text="+15" android:textDirection="ltr" android:textSize="9.5sp"
                    android:textStyle="bold" android:textColor="@color/widget_muted" />
            </LinearLayout>
        </LinearLayout>
    </LinearLayout>
</FrameLayout>
`, "utf8");

  fs.writeFileSync(path.join(layoutDir, "widget_stats.xml"), `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/widget_root" android:layout_width="match_parent"
    android:layout_height="match_parent" android:orientation="vertical"
    android:gravity="center_vertical"
    android:paddingStart="12dp" android:paddingEnd="12dp"
    android:paddingTop="8dp" android:paddingBottom="8dp"
    android:background="@drawable/widget_bg">
    <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
        android:orientation="horizontal" android:gravity="center_vertical">
        <TextView android:id="@+id/widget_title" android:layout_width="0dp" android:layout_weight="1"
            android:layout_height="wrap_content" android:textSize="13.5sp" android:textStyle="bold"
            android:maxLines="1" android:ellipsize="end"
            android:textColor="@color/widget_text"
            android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="2" />
        <TextView android:id="@+id/widget_streak" android:layout_width="wrap_content"
            android:layout_height="wrap_content" android:textSize="11.5sp" android:textStyle="bold"
            android:textColor="@color/widget_accent"
            android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
    </LinearLayout>
    <ProgressBar android:id="@+id/widget_progress" style="?android:attr/progressBarStyleHorizontal"
        android:layout_width="match_parent" android:layout_height="6dp" android:layout_marginTop="4dp"
        android:max="100" android:progress="0"
        android:progressDrawable="@drawable/widget_progress_bg" />
    <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
        android:orientation="horizontal" android:gravity="center_vertical" android:layout_marginTop="2dp">
        <TextView android:id="@+id/widget_percent" android:layout_width="0dp" android:layout_weight="1"
            android:layout_height="wrap_content" android:textSize="10.5sp" android:textColor="@color/widget_muted"
            android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
        <TextView android:id="@+id/widget_week" android:layout_width="wrap_content"
            android:layout_height="wrap_content" android:textSize="11.5sp" android:textColor="@color/widget_accent"
            android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
    </LinearLayout>
    <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
        android:orientation="horizontal" android:layout_marginTop="4dp">
        <LinearLayout android:layout_width="0dp" android:layout_weight="1"
            android:layout_height="wrap_content" android:orientation="vertical" android:gravity="center">
            <TextView android:id="@+id/widget_reading" android:layout_width="wrap_content"
                android:layout_height="wrap_content" android:textSize="15sp" android:textStyle="bold"
                android:textColor="@color/widget_text"
                android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="2" />
            <TextView android:layout_width="wrap_content" android:layout_height="wrap_content"
                android:textSize="10sp" android:maxLines="1" android:text="@string/saad_widget_lbl_reading"
                android:textColor="@color/widget_muted" />
        </LinearLayout>
        <LinearLayout android:layout_width="0dp" android:layout_weight="1"
            android:layout_height="wrap_content" android:orientation="vertical" android:gravity="center">
            <TextView android:id="@+id/widget_podcast" android:layout_width="wrap_content"
                android:layout_height="wrap_content" android:textSize="15sp" android:textStyle="bold"
                android:textColor="@color/widget_text"
                android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="2" />
            <TextView android:layout_width="wrap_content" android:layout_height="wrap_content"
                android:textSize="10sp" android:maxLines="1" android:text="@string/saad_widget_lbl_podcast"
                android:textColor="@color/widget_muted" />
        </LinearLayout>
        <LinearLayout android:layout_width="0dp" android:layout_weight="1"
            android:layout_height="wrap_content" android:orientation="vertical" android:gravity="center">
            <TextView android:id="@+id/widget_pages" android:layout_width="wrap_content"
                android:layout_height="wrap_content" android:textSize="15sp" android:textStyle="bold"
                android:textColor="@color/widget_text"
                android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="2" />
            <TextView android:layout_width="wrap_content" android:layout_height="wrap_content"
                android:textSize="10sp" android:maxLines="1" android:text="@string/saad_widget_lbl_pages"
                android:textColor="@color/widget_muted" />
        </LinearLayout>
    </LinearLayout>
</LinearLayout>
`, "utf8");

  // Slim 4x1 stats strip.
  fs.writeFileSync(path.join(layoutDir, "widget_stats_slim.xml"), `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/widget_root" android:layout_width="match_parent"
    android:layout_height="match_parent" android:orientation="horizontal"
    android:gravity="center_vertical"
    android:paddingStart="12dp" android:paddingEnd="12dp"
    android:paddingTop="5dp" android:paddingBottom="5dp"
    android:background="@drawable/widget_bg">
    <TextView android:id="@+id/widget_streak" android:layout_width="wrap_content"
        android:layout_height="wrap_content" android:paddingStart="9dp" android:paddingEnd="9dp"
        android:paddingTop="3dp" android:paddingBottom="3dp"
        android:textSize="11.5sp" android:textStyle="bold" android:maxLines="1"
        android:textColor="@color/widget_accent" android:background="@drawable/widget_pill_accent_bg" />
    <LinearLayout android:layout_width="0dp" android:layout_height="wrap_content"
        android:layout_weight="1" android:layout_marginStart="9dp" android:layout_marginEnd="9dp"
        android:orientation="vertical">
        <TextView android:id="@+id/widget_title" android:layout_width="match_parent"
            android:layout_height="wrap_content" android:maxLines="1" android:ellipsize="end"
            android:textSize="11.5sp" android:textStyle="bold" android:textColor="@color/widget_text"
            android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
        <ProgressBar android:id="@+id/widget_progress" style="?android:attr/progressBarStyleHorizontal"
            android:layout_width="match_parent" android:layout_height="4.5dp"
            android:layout_marginTop="4dp" android:max="100" android:progress="0"
            android:progressDrawable="@drawable/widget_progress_bg" />
    </LinearLayout>
    <TextView android:id="@+id/widget_week" android:layout_width="wrap_content"
        android:layout_height="wrap_content" android:textSize="10.5sp" android:maxLines="1"
        android:textColor="@color/widget_accent"
        android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
</LinearLayout>
`, "utf8");

  // Large 4x3/4x4 stats card: hero focus + 3 glass tiles + 7-day mini bars.
  const barCol = (i) => `            <LinearLayout android:layout_width="0dp" android:layout_weight="1"
                android:layout_height="wrap_content" android:orientation="vertical" android:gravity="center_horizontal">
                <ProgressBar android:id="@+id/widget_bar_${i}" style="?android:attr/progressBarStyleHorizontal"
                    android:layout_width="10dp" android:layout_height="28dp"
                    android:max="100" android:progress="4"
                    android:progressDrawable="@drawable/widget_vbar_bg" />
                <TextView android:id="@+id/widget_dot_${i}" android:layout_width="wrap_content"
                    android:layout_height="wrap_content" android:layout_marginTop="1dp"
                    android:textSize="8sp" android:textColor="@color/widget_accent" />
                <TextView android:id="@+id/widget_day_${i}" android:layout_width="wrap_content"
                    android:layout_height="wrap_content" android:maxLines="1"
                    android:textSize="8.5sp" android:textColor="@color/widget_muted" />
            </LinearLayout>`;
  fs.writeFileSync(path.join(layoutDir, "widget_stats_large.xml"), `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/widget_root" android:layout_width="match_parent"
    android:layout_height="match_parent" android:orientation="vertical"
    android:gravity="center_vertical"
    android:paddingStart="12dp" android:paddingEnd="12dp"
    android:paddingTop="10dp" android:paddingBottom="10dp"
    android:background="@drawable/widget_bg">
    <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
        android:orientation="horizontal" android:gravity="center_vertical">
        <TextView android:id="@+id/widget_title" android:layout_width="0dp" android:layout_weight="1"
            android:layout_height="wrap_content" android:textSize="13sp" android:textStyle="bold"
            android:maxLines="1" android:ellipsize="end" android:textColor="@color/widget_text"
            android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="2" />
        <TextView android:id="@+id/widget_streak" android:layout_width="wrap_content"
            android:layout_height="wrap_content" android:paddingStart="9dp" android:paddingEnd="9dp"
            android:paddingTop="2dp" android:paddingBottom="2dp"
            android:textSize="10.5sp" android:textStyle="bold" android:maxLines="1"
            android:textColor="@color/widget_accent" android:background="@drawable/widget_pill_accent_bg" />
    </LinearLayout>
    <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
        android:orientation="horizontal" android:gravity="center_vertical" android:layout_marginTop="4dp">
        <TextView android:id="@+id/widget_hero_value" android:layout_width="0dp" android:layout_weight="1"
            android:layout_height="wrap_content" android:textSize="19sp" android:textStyle="bold"
            android:maxLines="1" android:textColor="@color/widget_text"
            android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="2" />
        <TextView android:id="@+id/widget_hero_meta" android:layout_width="wrap_content"
            android:layout_height="wrap_content" android:textSize="11.5sp" android:textStyle="bold"
            android:maxLines="1" android:textColor="@color/widget_accent"
            android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
    </LinearLayout>
    <ProgressBar android:id="@+id/widget_progress" style="?android:attr/progressBarStyleHorizontal"
        android:layout_width="match_parent" android:layout_height="6dp" android:layout_marginTop="4dp"
        android:max="100" android:progress="0"
        android:progressDrawable="@drawable/widget_progress_bg" />
    <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
        android:orientation="horizontal" android:layout_marginTop="7dp">
        <LinearLayout android:layout_width="0dp" android:layout_weight="1"
            android:layout_height="wrap_content" android:orientation="vertical" android:gravity="center"
            android:paddingTop="4dp" android:paddingBottom="4dp" android:layout_marginEnd="4dp"
            android:background="@drawable/widget_tile_bg">
            <TextView android:id="@+id/widget_reading" android:layout_width="wrap_content"
                android:layout_height="wrap_content" android:textSize="14sp" android:textStyle="bold"
                android:textColor="@color/widget_text" />
            <TextView android:layout_width="wrap_content" android:layout_height="wrap_content"
                android:textSize="9.5sp" android:maxLines="1" android:text="@string/saad_widget_lbl_reading"
                android:textColor="@color/widget_muted" />
        </LinearLayout>
        <LinearLayout android:layout_width="0dp" android:layout_weight="1"
            android:layout_height="wrap_content" android:orientation="vertical" android:gravity="center"
            android:paddingTop="4dp" android:paddingBottom="4dp"
            android:layout_marginStart="2dp" android:layout_marginEnd="2dp"
            android:background="@drawable/widget_tile_bg">
            <TextView android:id="@+id/widget_podcast" android:layout_width="wrap_content"
                android:layout_height="wrap_content" android:textSize="14sp" android:textStyle="bold"
                android:textColor="@color/widget_text" />
            <TextView android:layout_width="wrap_content" android:layout_height="wrap_content"
                android:textSize="9.5sp" android:maxLines="1" android:text="@string/saad_widget_lbl_podcast"
                android:textColor="@color/widget_muted" />
        </LinearLayout>
        <LinearLayout android:layout_width="0dp" android:layout_weight="1"
            android:layout_height="wrap_content" android:orientation="vertical" android:gravity="center"
            android:paddingTop="4dp" android:paddingBottom="4dp" android:layout_marginStart="4dp"
            android:background="@drawable/widget_tile_bg">
            <TextView android:id="@+id/widget_pages" android:layout_width="wrap_content"
                android:layout_height="wrap_content" android:textSize="14sp" android:textStyle="bold"
                android:textColor="@color/widget_text" />
            <TextView android:layout_width="wrap_content" android:layout_height="wrap_content"
                android:textSize="9.5sp" android:maxLines="1" android:text="@string/saad_widget_lbl_pages"
                android:textColor="@color/widget_muted" />
        </LinearLayout>
    </LinearLayout>
    <LinearLayout android:id="@+id/widget_bars_row" android:layout_width="match_parent"
        android:layout_height="wrap_content" android:orientation="vertical" android:layout_marginTop="7dp">
        <TextView android:layout_width="match_parent" android:layout_height="wrap_content"
            android:textSize="9.5sp" android:textColor="@color/widget_muted"
            android:text="@string/saad_widget_last7" android:layout_marginBottom="3dp" />
        <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
            android:orientation="horizontal" android:gravity="bottom">
${[0, 1, 2, 3, 4, 5, 6].map(barCol).join("\n")}
        </LinearLayout>
    </LinearLayout>
</LinearLayout>
`, "utf8");

  // Configuration sheet layout (slim frosted glass card over dimmed wallpaper).
  fs.writeFileSync(path.join(layoutDir, "activity_widget_config.xml"), `<?xml version="1.0" encoding="utf-8"?>
<ScrollView xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent" android:layout_height="match_parent"
    android:fillViewport="true" android:fitsSystemWindows="true">
    <FrameLayout android:layout_width="match_parent" android:layout_height="wrap_content"
        android:padding="18dp">
        <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
            android:layout_gravity="center" android:orientation="vertical"
            android:padding="18dp" android:background="@drawable/widget_cfg_sheet_bg">
            <TextView android:layout_width="match_parent" android:layout_height="wrap_content"
                android:text="@string/saad_widget_cfg_title"
                android:textSize="18sp" android:textStyle="bold"
                android:textColor="@color/widget_text" android:textDirection="locale" />
            <TextView android:id="@+id/cfg_widget_name" android:layout_width="match_parent"
                android:layout_height="wrap_content" android:layout_marginTop="2dp"
                android:textSize="12.5sp" android:textColor="@color/widget_muted"
                android:textDirection="locale" />

            <LinearLayout android:id="@+id/cfg_preview_card" android:layout_width="match_parent"
                android:layout_height="wrap_content" android:layout_marginTop="14dp"
                android:orientation="horizontal" android:gravity="center_vertical"
                android:paddingStart="12dp" android:paddingEnd="12dp"
                android:paddingTop="10dp" android:paddingBottom="10dp"
                android:background="@drawable/widget_bg">
                <ImageView android:id="@+id/cfg_preview_cover" android:layout_width="38dp"
                    android:layout_height="48dp" android:layout_marginEnd="10dp"
                    android:scaleType="centerCrop" android:background="@drawable/widget_cover_bg"
                    android:padding="6dp" android:src="@drawable/ic_widget_book"
                    android:contentDescription="@null" />
                <LinearLayout android:layout_width="0dp" android:layout_height="wrap_content"
                    android:layout_weight="1" android:orientation="vertical">
                    <TextView android:id="@+id/cfg_preview_title" android:layout_width="match_parent"
                        android:layout_height="wrap_content" android:maxLines="1" android:ellipsize="end"
                        android:textSize="13.5sp" android:textStyle="bold" android:textColor="@color/widget_text"
                        android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1.5" />
                    <TextView android:id="@+id/cfg_preview_subtitle" android:layout_width="match_parent"
                        android:layout_height="wrap_content" android:maxLines="1" android:ellipsize="end"
                        android:textSize="11sp" android:textColor="@color/widget_muted"
                        android:shadowColor="@color/widget_text_shadow" android:shadowDy="1" android:shadowRadius="1" />
                    <ProgressBar android:layout_width="match_parent" android:layout_height="4.5dp"
                        style="?android:attr/progressBarStyleHorizontal" android:layout_marginTop="5dp"
                        android:max="100" android:progress="62"
                        android:progressDrawable="@drawable/widget_progress_bg" />
                </LinearLayout>
                <TextView android:id="@+id/cfg_preview_extra" android:layout_width="wrap_content"
                    android:layout_height="wrap_content" android:layout_marginStart="8dp"
                    android:paddingStart="9dp" android:paddingEnd="9dp"
                    android:paddingTop="3dp" android:paddingBottom="3dp"
                    android:textSize="10.5sp" android:textStyle="bold"
                    android:textColor="@color/widget_accent" android:background="@drawable/widget_pill_accent_bg" />
            </LinearLayout>

            <TextView android:layout_width="match_parent" android:layout_height="wrap_content"
                android:layout_marginTop="16dp" android:text="@string/saad_widget_cfg_glass"
                android:textSize="12.5sp" android:textStyle="bold"
                android:textColor="@color/widget_text" android:textDirection="locale" />
            <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
                android:layout_marginTop="8dp" android:orientation="horizontal">
                <TextView android:id="@+id/cfg_glass_clear" android:layout_width="0dp" android:layout_weight="1"
                    android:layout_height="wrap_content" android:minHeight="48dp" android:gravity="center"
                    android:layout_marginEnd="4dp" android:textSize="12.5sp" android:textStyle="bold"
                    android:clickable="true" android:focusable="true"
                    android:text="@string/saad_widget_cfg_clear"
                    android:background="@drawable/widget_cfg_option_bg" android:textColor="@color/widget_text" />
                <TextView android:id="@+id/cfg_glass_frosted" android:layout_width="0dp" android:layout_weight="1"
                    android:layout_height="wrap_content" android:minHeight="48dp" android:gravity="center"
                    android:layout_marginStart="2dp" android:layout_marginEnd="2dp"
                    android:textSize="12.5sp" android:textStyle="bold"
                    android:clickable="true" android:focusable="true"
                    android:text="@string/saad_widget_cfg_frosted"
                    android:background="@drawable/widget_cfg_option_bg" android:textColor="@color/widget_text" />
                <TextView android:id="@+id/cfg_glass_solid" android:layout_width="0dp" android:layout_weight="1"
                    android:layout_height="wrap_content" android:minHeight="48dp" android:gravity="center"
                    android:layout_marginStart="4dp" android:textSize="12.5sp" android:textStyle="bold"
                    android:clickable="true" android:focusable="true"
                    android:text="@string/saad_widget_cfg_solid"
                    android:background="@drawable/widget_cfg_option_bg" android:textColor="@color/widget_text" />
            </LinearLayout>

            <LinearLayout android:id="@+id/cfg_cover_section" android:layout_width="match_parent"
                android:layout_height="wrap_content" android:orientation="vertical" android:layout_marginTop="14dp">
                <TextView android:layout_width="match_parent" android:layout_height="wrap_content"
                    android:text="@string/saad_widget_cfg_cover"
                    android:textSize="12.5sp" android:textStyle="bold"
                    android:textColor="@color/widget_text" android:textDirection="locale" />
                <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
                    android:layout_marginTop="8dp" android:orientation="horizontal">
                    <TextView android:id="@+id/cfg_cover_show" android:layout_width="0dp" android:layout_weight="1"
                        android:layout_height="wrap_content" android:minHeight="48dp" android:gravity="center"
                        android:layout_marginEnd="4dp" android:textSize="12.5sp" android:textStyle="bold"
                        android:clickable="true" android:focusable="true"
                        android:text="@string/saad_widget_cfg_show"
                        android:background="@drawable/widget_cfg_option_bg" android:textColor="@color/widget_text" />
                    <TextView android:id="@+id/cfg_cover_hide" android:layout_width="0dp" android:layout_weight="1"
                        android:layout_height="wrap_content" android:minHeight="48dp" android:gravity="center"
                        android:layout_marginStart="4dp" android:textSize="12.5sp" android:textStyle="bold"
                        android:clickable="true" android:focusable="true"
                        android:text="@string/saad_widget_cfg_hide"
                        android:background="@drawable/widget_cfg_option_bg" android:textColor="@color/widget_text" />
                </LinearLayout>
            </LinearLayout>

            <LinearLayout android:id="@+id/cfg_art_bg_section" android:layout_width="match_parent"
                android:layout_height="wrap_content" android:orientation="vertical" android:layout_marginTop="14dp"
                android:visibility="gone">
                <TextView android:layout_width="match_parent" android:layout_height="wrap_content"
                    android:text="@string/saad_widget_cfg_artwork_bg"
                    android:textSize="12.5sp" android:textStyle="bold"
                    android:textColor="@color/widget_text" android:textDirection="locale" />
                <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
                    android:layout_marginTop="8dp" android:orientation="horizontal">
                    <TextView android:id="@+id/cfg_art_bg_show" android:layout_width="0dp" android:layout_weight="1"
                        android:layout_height="wrap_content" android:minHeight="48dp" android:gravity="center"
                        android:layout_marginEnd="4dp" android:textSize="12.5sp" android:textStyle="bold"
                        android:clickable="true" android:focusable="true"
                        android:text="@string/saad_widget_cfg_show"
                        android:background="@drawable/widget_cfg_option_bg" android:textColor="@color/widget_text" />
                    <TextView android:id="@+id/cfg_art_bg_hide" android:layout_width="0dp" android:layout_weight="1"
                        android:layout_height="wrap_content" android:minHeight="48dp" android:gravity="center"
                        android:layout_marginStart="4dp" android:textSize="12.5sp" android:textStyle="bold"
                        android:clickable="true" android:focusable="true"
                        android:text="@string/saad_widget_cfg_hide"
                        android:background="@drawable/widget_cfg_option_bg" android:textColor="@color/widget_text" />
                </LinearLayout>
            </LinearLayout>

            <TextView android:id="@+id/cfg_content_label" android:layout_width="match_parent"
                android:layout_height="wrap_content" android:layout_marginTop="14dp"
                android:textSize="12.5sp" android:textStyle="bold"
                android:textColor="@color/widget_text" android:textDirection="locale" />
            <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
                android:layout_marginTop="8dp" android:orientation="horizontal">
                <TextView android:id="@+id/cfg_content_a" android:layout_width="0dp" android:layout_weight="1"
                    android:layout_height="wrap_content" android:minHeight="48dp" android:gravity="center"
                    android:layout_marginEnd="4dp" android:textSize="12.5sp" android:textStyle="bold"
                    android:clickable="true" android:focusable="true"
                    android:background="@drawable/widget_cfg_option_bg" android:textColor="@color/widget_text" />
                <TextView android:id="@+id/cfg_content_b" android:layout_width="0dp" android:layout_weight="1"
                    android:layout_height="wrap_content" android:minHeight="48dp" android:gravity="center"
                    android:layout_marginStart="4dp" android:textSize="12.5sp" android:textStyle="bold"
                    android:clickable="true" android:focusable="true"
                    android:background="@drawable/widget_cfg_option_bg" android:textColor="@color/widget_text" />
            </LinearLayout>

            <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content"
                android:layout_marginTop="20dp" android:orientation="horizontal">
                <TextView android:id="@+id/cfg_btn_cancel" android:layout_width="0dp" android:layout_weight="1"
                    android:layout_height="wrap_content" android:minHeight="48dp" android:gravity="center"
                    android:layout_marginEnd="6dp" android:textSize="14sp" android:textStyle="bold"
                    android:clickable="true" android:focusable="true"
                    android:text="@string/saad_widget_cfg_cancel"
                    android:background="@drawable/widget_cfg_option_bg" android:textColor="@color/widget_text" />
                <TextView android:id="@+id/cfg_btn_save" android:layout_width="0dp" android:layout_weight="1.35"
                    android:layout_height="wrap_content" android:minHeight="48dp" android:gravity="center"
                    android:layout_marginStart="6dp" android:textSize="14sp" android:textStyle="bold"
                    android:clickable="true" android:focusable="true"
                    android:text="@string/saad_widget_cfg_save"
                    android:background="@drawable/widget_btn_bg" android:textColor="#FFF8F4" />
            </LinearLayout>
        </LinearLayout>
    </FrameLayout>
</ScrollView>
`, "utf8");

  const glassCardXml = (top, bottom, border, radius = "24dp") => `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item>
        <shape android:shape="rectangle">
            <corners android:radius="${radius}" />
            <gradient android:angle="270"
                android:startColor="${top}"
                android:endColor="${bottom}" />
            <stroke android:width="2dp" android:color="${border}" />
        </shape>
    </item>
    <item android:left="1dp" android:top="1dp" android:right="1dp" android:bottom="1dp">
        <shape android:shape="rectangle">
            <corners android:radius="${radius}" />
            <gradient android:angle="270"
                android:startColor="@color/widget_sheen"
                android:endColor="#00FFFFFF" />
        </shape>
    </item>
</layer-list>
`;
  fs.writeFileSync(path.join(drawableDir2, "widget_bg.xml"),
    glassCardXml("@color/widget_glass_top", "@color/widget_glass_bottom", "@color/widget_border"), "utf8");
  fs.writeFileSync(path.join(drawableDir2, "widget_bg_clear.xml"),
    glassCardXml("@color/widget_clear_top", "@color/widget_clear_bottom", "@color/widget_clear_border"), "utf8");
  fs.writeFileSync(path.join(drawableDir2, "widget_bg_solid.xml"),
    glassCardXml("@color/widget_solid_top", "@color/widget_solid_bottom", "@color/widget_solid_border"), "utf8");
  fs.writeFileSync(path.join(drawableDir2, "widget_cfg_sheet_bg.xml"),
    glassCardXml("@color/widget_cfg_sheet_top", "@color/widget_cfg_sheet_bottom", "@color/widget_border", "28dp"), "utf8");
  fs.writeFileSync(path.join(drawableDir2, "widget_tile_bg.xml"), `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <corners android:radius="12dp" />
    <solid android:color="@color/widget_ctrl_fill" />
    <stroke android:width="1dp" android:color="@color/widget_divider" />
</shape>
`, "utf8");
  fs.writeFileSync(path.join(drawableDir2, "widget_pill_accent_bg.xml"), `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <corners android:radius="999dp" />
    <solid android:color="@color/widget_accent_pill_fill" />
</shape>
`, "utf8");
  fs.writeFileSync(path.join(drawableDir2, "widget_podcast_scrim.xml"), `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item>
        <shape android:shape="rectangle">
            <corners android:radius="24dp" />
            <gradient android:angle="270"
                android:startColor="#592A0C16"
                android:centerColor="#801F0B12"
                android:endColor="#A616080D" />
            <stroke android:width="1dp" android:color="#4DFFF8F4" />
        </shape>
    </item>
    <item android:left="1dp" android:top="1dp" android:right="1dp" android:bottom="1dp">
        <shape android:shape="rectangle">
            <corners android:radius="24dp" />
            <gradient android:angle="270"
                android:startColor="#29FFFFFF"
                android:endColor="#00FFFFFF" />
        </shape>
    </item>
</layer-list>
`, "utf8");
  fs.writeFileSync(path.join(drawableDir2, "widget_ctrl_art_bg.xml"), `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="oval">
    <solid android:color="#33FFFFFF" />
    <stroke android:width="1dp" android:color="#4DFFF8F4" />
</shape>
`, "utf8");
  fs.writeFileSync(path.join(drawableDir2, "widget_track_art_bg.xml"), `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <corners android:radius="99dp" />
    <solid android:color="#3BFFF8F4" />
</shape>
`, "utf8");
  fs.writeFileSync(path.join(drawableDir2, "widget_pill_art_bg.xml"), `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <corners android:radius="999dp" />
    <solid android:color="#47C4324B" />
    <stroke android:width="1dp" android:color="#4DFFF8F4" />
</shape>
`, "utf8");
  fs.writeFileSync(path.join(drawableDir2, "widget_cfg_option_bg.xml"), `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <corners android:radius="14dp" />
    <solid android:color="@color/widget_cfg_option_fill" />
    <stroke android:width="1dp" android:color="@color/widget_border" />
</shape>
`, "utf8");
  fs.writeFileSync(path.join(drawableDir2, "widget_cfg_option_active_bg.xml"), `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <corners android:radius="14dp" />
    <gradient android:angle="315" android:startColor="#E0C4324B" android:endColor="#EB8F1D31" />
    <stroke android:width="1dp" android:color="#66FFFFFF" />
</shape>
`, "utf8");
  fs.writeFileSync(path.join(drawableDir2, "widget_vbar_bg.xml"), `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:id="@android:id/background">
        <shape android:shape="rectangle">
            <corners android:radius="99dp" />
            <solid android:color="@color/widget_track" />
        </shape>
    </item>
    <item android:id="@android:id/progress">
        <clip android:clipOrientation="vertical" android:gravity="bottom">
            <shape android:shape="rectangle">
                <corners android:radius="99dp" />
                <gradient android:angle="90" android:startColor="#99C4324B" android:endColor="#E6EC6B7E" />
            </shape>
        </clip>
    </item>
</layer-list>
`, "utf8");
  fs.writeFileSync(path.join(drawableDir2, "widget_cover_bg.xml"), `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <corners android:radius="10dp" />
    <solid android:color="@color/widget_track" />
    <stroke android:width="1dp" android:color="@color/widget_border" />
</shape>
`, "utf8");
  fs.writeFileSync(path.join(drawableDir2, "widget_btn_bg.xml"), `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <corners android:radius="999dp" />
    <gradient android:angle="315" android:startColor="#D9C4324B" android:endColor="#E68F1D31" />
    <stroke android:width="1dp" android:color="#55FFFFFF" />
</shape>
`, "utf8");
  fs.writeFileSync(path.join(drawableDir2, "widget_ctrl_bg.xml"), `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="oval">
    <solid android:color="@color/widget_ctrl_fill" />
    <stroke android:width="1dp" android:color="@color/widget_border" />
</shape>
`, "utf8");
  fs.writeFileSync(path.join(drawableDir2, "widget_progress_bg.xml"), `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:id="@android:id/background">
        <shape android:shape="rectangle">
            <corners android:radius="99dp" />
            <solid android:color="@color/widget_track" />
        </shape>
    </item>
    <item android:id="@android:id/progress">
        <clip>
            <shape android:shape="rectangle">
                <corners android:radius="99dp" />
                <gradient android:angle="0" android:startColor="#C4324B" android:endColor="#EC6B7E" />
            </shape>
        </clip>
    </item>
</layer-list>
`, "utf8");
  const vec = (pathData, color="@color/widget_accent") => `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp"
    android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="${color}" android:pathData="${pathData}" />
</vector>
`;
  fs.writeFileSync(path.join(drawableDir2, "ic_widget_book.xml"),
    vec("M18,2H6c-1.1,0 -2,0.9 -2,2v16c0,1.1 0.9,2 2,2h12c1.1,0 2,-0.9 2,-2V4c0,-1.1 -0.9,-2 -2,-2zM9,4h2v6l-1,-0.75L9,10z"), "utf8");
  fs.writeFileSync(path.join(drawableDir2, "ic_widget_podcast.xml"), `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#00000000" android:strokeColor="@color/widget_accent" android:strokeWidth="2" android:strokeLineCap="round" android:pathData="M16.85,18.58a9,9 0,1 0,-9.7 0"/>
    <path android:fillColor="#00000000" android:strokeColor="@color/widget_accent" android:strokeWidth="2" android:strokeLineCap="round" android:pathData="M8,14a5,5 0,1 1,8 0"/>
    <path android:fillColor="@color/widget_accent" android:pathData="M12,9.9a1.1,1.1 0,1 0,0.01 0z"/>
    <path android:fillColor="@color/widget_accent" android:pathData="M13,17a1,1 0,1 0,-2 0l0.5,4.5a0.5,0.5 0,1 0,1 0z"/>
</vector>
`, "utf8");
  fs.writeFileSync(path.join(drawableDir2, "ic_widget_play.xml"), vec("M8,5v14l11,-7z", "#FFF8F4"), "utf8");
  fs.writeFileSync(path.join(drawableDir2, "ic_widget_pause.xml"), vec("M6,19h4V5H6v14zM14,5v14h4V5h-4z", "#FFF8F4"), "utf8");
  fs.writeFileSync(path.join(drawableDir2, "ic_widget_rewind.xml"),
    vec("M11,18V6l-8.5,6 8.5,6zM11,6l8.5,6 -8.5,6z", "@color/widget_text"), "utf8");
  fs.writeFileSync(path.join(drawableDir2, "ic_widget_forward.xml"),
    vec("M4,18l8.5,-6L4,6v12zM13,6v12l8.5,-6z", "@color/widget_text"), "utf8");
  for (const [name, layout, label] of [
    ["widget_continue_reading_info", "widget_continue_reading", "saad_widget_reading_name"],
    ["widget_podcast_info", "widget_podcast", "saad_widget_podcast_name"],
    ["widget_stats_info", "widget_stats", "saad_widget_stats_name"]
  ]) {
    fs.writeFileSync(path.join(xmlDir2, name + ".xml"), `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:minWidth="240dp" android:minHeight="84dp"
    android:minResizeWidth="180dp" android:minResizeHeight="44dp"
    android:maxResizeWidth="560dp" android:maxResizeHeight="440dp"
    android:targetCellWidth="4" android:targetCellHeight="2"
    android:updatePeriodMillis="0" android:initialLayout="@layout/${layout}"
    android:previewLayout="@layout/${layout}" android:description="@string/${label}"
    android:configure="com.safaqatkitabiya.saad.widgets.SaadWidgetConfigActivity"
    android:widgetFeatures="reconfigurable|configuration_optional"
    android:resizeMode="horizontal|vertical" android:widgetCategory="home_screen" />
`, "utf8");
  }
  for (const [dirName, glassTop, glassBottom, sheen, border, text, muted, accent, track, ctrlFill, shadow, clearTop, clearBottom, clearBorder, solidTop, solidBottom, solidBorder, sheetTop, sheetBottom, optFill, pillFill, divider] of [
    ["values",       "#26FFFBF6", "#1AFFF7F0", "#1AFFFFFF", "#B3FFFFFF", "#1F1215", "#4A353A", "#8F1D31", "#261F1215", "#4DFFFFFF", "#73FFFBF6", "#59FFFBF6", "#14FFF7F0", "#99FFFFFF", "#EBFFFBF6", "#DEFFF7F0", "#D9FFFFFF", "#F2FFFBF6", "#E8F6ECE3", "#66FFFFFF", "#22C4324B", "#1F1F1215"],
    ["values-night", "#26181014", "#1A181014", "#0DFFFFFF", "#47FFF8F4", "#FFF8F4", "#E4D7D2", "#FF9AAD", "#33FFF8F4", "#26FFFFFF", "#80000000", "#59181014", "#14181014", "#40FFF8F4", "#E6181014", "#D9181014", "#5CFFF8F4", "#ED20151A", "#E6160E12", "#26FFF8F4", "#38FF9AAD", "#29FFF8F4"]
  ]) {
    const d = path.join(RES_DIR, dirName); ensureDir(d);
    fs.writeFileSync(path.join(d, "widget_colors.xml"), `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="widget_bg">${glassTop}</color>
    <color name="widget_glass_top">${glassTop}</color>
    <color name="widget_glass_bottom">${glassBottom}</color>
    <color name="widget_sheen">${sheen}</color>
    <color name="widget_border">${border}</color>
    <color name="widget_text">${text}</color>
    <color name="widget_muted">${muted}</color>
    <color name="widget_accent">${accent}</color>
    <color name="widget_track">${track}</color>
    <color name="widget_ctrl_fill">${ctrlFill}</color>
    <color name="widget_text_shadow">${shadow}</color>
    <color name="widget_clear_top">${clearTop}</color>
    <color name="widget_clear_bottom">${clearBottom}</color>
    <color name="widget_clear_border">${clearBorder}</color>
    <color name="widget_solid_top">${solidTop}</color>
    <color name="widget_solid_bottom">${solidBottom}</color>
    <color name="widget_solid_border">${solidBorder}</color>
    <color name="widget_cfg_sheet_top">${sheetTop}</color>
    <color name="widget_cfg_sheet_bottom">${sheetBottom}</color>
    <color name="widget_cfg_option_fill">${optFill}</color>
    <color name="widget_accent_pill_fill">${pillFill}</color>
    <color name="widget_divider">${divider}</color>
</resources>
`, "utf8");
    fs.writeFileSync(path.join(d, "styles_widget.xml"), `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.Saad.WidgetConfig" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="android:windowIsTranslucent">true</item>
        <item name="android:windowBackground">@android:color/transparent</item>
        <item name="android:windowNoTitle">true</item>
        <item name="android:backgroundDimEnabled">true</item>
        <item name="android:backgroundDimAmount">0.36</item>
        <item name="android:statusBarColor">@android:color/transparent</item>
        <item name="android:navigationBarColor">@android:color/transparent</item>
    </style>
</resources>
`, "utf8");
  }

  console.log("[SAAD Android] Generated configurable responsive frosted-glass widgets (RemoteViews, no Compose/Glance).");
}


/* Task 12: Quick Settings tile + ACTION_PROCESS_TEXT (system touches).
   Tile reads the Task 10 widget snapshot (offline, app closed) and talks
   to the Task 7 Media3 service; cloud books show title only, never an
   excerpt. Process-text runs through its own activity-alias so Task 5
   file intents and Task 6 deep links are untouched. */
function writeSaadSystemTouches() {
  const dir = path.join(JAVA_PKG_DIR, "system");
  ensureDir(dir);
  const tile = `package com.safaqatkitabiya.saad.system;

import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;

import com.google.common.util.concurrent.ListenableFuture;
import com.google.common.util.concurrent.MoreExecutors;
import com.safaqatkitabiya.saad.MainActivity;
import com.safaqatkitabiya.saad.R;
import com.safaqatkitabiya.saad.media.SaadMediaSessionService;
import com.safaqatkitabiya.saad.widgets.SaadWidgetDataStore;

import org.json.JSONObject;

/* Quick Settings tile (Task 12). Smart mode: pause the podcast while it
   plays, otherwise continue reading. Works offline from the widget
   snapshot even when the app is fully closed. */
public class SaadQuickSettingsTileService extends TileService {
    private static final String PREFS = "saad_system_touches_prefs";

    public static String mode(Context ctx) {
        String m = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString("tileMode", "smart");
        return ("continue_reading".equals(m) || "podcast_toggle".equals(m)) ? m : "smart";
    }
    public static void setMode(Context ctx, String mode) {
        String m = ("continue_reading".equals(mode) || "podcast_toggle".equals(mode))
            ? mode : "smart";
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("tileMode", m).apply();
        refresh(ctx);
    }
    public static void refresh(Context ctx) {
        try {
            if (Build.VERSION.SDK_INT >= 24) {
                TileService.requestListeningState(ctx,
                    new ComponentName(ctx, SaadQuickSettingsTileService.class));
            }
        } catch (Exception ignored) {}
    }

    @Override public void onStartListening() { super.onStartListening(); updateTile(); }
    @Override public void onTileAdded() { super.onTileAdded(); updateTile(); }

    private void updateTile() {
        Tile t = getQsTile();
        if (t == null) return;
        try {
            JSONObject snap = SaadWidgetDataStore.snapshot(this);
            JSONObject ep = snap.optJSONObject("podcast");
            JSONObject book = snap.optJSONObject("continueReading");
            boolean playing = ep != null && ep.optBoolean("isPlaying", false);
            String m = mode(this);
            boolean active = playing && !"continue_reading".equals(m);
            t.setState(active ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
            try { t.setLabel(getString(R.string.saad_qs_tile_label)); }
            catch (Exception e) { t.setLabel("SAAD"); }
            // Title only — never a cloud-book excerpt (Task 3 shield).
            String subtitle = "";
            if ("podcast_toggle".equals(m) || (playing && "smart".equals(m))) {
                subtitle = ep == null ? "" : ep.optString("title", "");
            } else if (book != null) {
                subtitle = book.optString("title", "");
            }
            if (Build.VERSION.SDK_INT >= 29) t.setSubtitle(subtitle);
            t.setContentDescription(subtitle.isEmpty() ? "SAAD" : subtitle);
            try { t.setIcon(Icon.createWithResource(this, R.drawable.ic_qs_saad_tile)); }
            catch (Exception ignored) {}
            t.updateTile();
        } catch (Exception ignored) {}
    }

    @Override public void onClick() {
        super.onClick();
        JSONObject snap = SaadWidgetDataStore.snapshot(this);
        JSONObject ep = snap.optJSONObject("podcast");
        boolean playing = ep != null && ep.optBoolean("isPlaying", false);
        String m = mode(this);
        if ("podcast_toggle".equals(m) || ("smart".equals(m) && playing)) {
            togglePodcast(ep);
            return;
        }
        JSONObject book = snap.optJSONObject("continueReading");
        String url = "saad://library";
        if (book != null && !book.optString("bookId", "").isEmpty()) {
            url = "saad://continue-reading?id=" + Uri.encode(book.optString("bookId", ""))
                + "&origin=" + Uri.encode(book.optString("origin", "safaqat_cloud"));
        }
        openApp(url);
    }

    private void openApp(String url) {
        Intent intent = new Intent(this, MainActivity.class);
        intent.setAction(Intent.ACTION_VIEW);
        intent.setData(Uri.parse(url));
        intent.putExtra("saad_shortcut_uri", url);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        Runnable run = () -> {
            try {
                if (Build.VERSION.SDK_INT >= 34) {
                    // Android 14+: PendingIntent overload only; the Intent
                    // overload throws UnsupportedOperationException.
                    PendingIntent pi = PendingIntent.getActivity(this, 1201, intent,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                    startActivityAndCollapse(pi);
                } else {
                    startActivityAndCollapse(intent);
                }
            } catch (Exception ignored) {}
        };
        if (isLocked()) unlockAndRun(run); else run.run();
    }

    private void togglePodcast(JSONObject ep) {
        try {
            SessionToken token = new SessionToken(this,
                new ComponentName(this, SaadMediaSessionService.class));
            ListenableFuture<MediaController> future =
                new MediaController.Builder(this, token).buildAsync();
            future.addListener(() -> {
                try {
                    MediaController c = future.get();
                    if (c.getCurrentMediaItem() == null) {
                        // Same in-app player load as the widget buttons.
                        sendBroadcast(new Intent(this,
                            com.safaqatkitabiya.saad.widgets.SaadWidgetActionReceiver.class)
                            .setAction(com.safaqatkitabiya.saad.widgets
                                .SaadWidgetActionReceiver.ACTION_TOGGLE));
                        return;
                    }
                    boolean nextPlaying = !c.isPlaying();
                    if (nextPlaying) c.play(); else c.pause();
                    JSONObject snap = SaadWidgetDataStore.snapshot(this);
                    JSONObject e = snap.optJSONObject("podcast");
                    if (e != null) {
                        e.put("isPlaying", nextPlaying);
                        snap.put("podcast", e);
                        SaadWidgetDataStore.saveSnapshot(this, snap);
                    }
                } catch (Exception ignored) {
                } finally {
                    try { MediaController.releaseFuture(future); } catch (Exception ignored) {}
                    SaadWidgetDataStore.updateAll(this);
                    refresh(this);
                    updateTile();
                }
            }, MoreExecutors.directExecutor());
        } catch (Exception ignored) {}
    }
}
`;
  fs.writeFileSync(path.join(dir, "SaadQuickSettingsTileService.java"), tile, "utf8");

  // Monochrome white 24dp tile icon (Android / One UI standard).
  const drawableDir = path.join(RES_DIR, "drawable");
  ensureDir(drawableDir);
  fs.writeFileSync(path.join(drawableDir, "ic_qs_saad_tile.xml"), `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#FFFFFF"
        android:pathData="M18,2H6C4.9,2 4,2.9 4,4v16c0,1.1 0.9,2 2,2h12c1.1,0 2,-0.9 2,-2V4c0,-1.1 -0.9,-2 -2,-2zM9,4h2v6l-1,-0.75L9,10V4z" />
</vector>
`, "utf8");
  console.log("[SAAD Android] Generated Quick Settings tile (Task 12).");
}

/* Task 11: native biometric lock + recents privacy. Existing WebAuthn/web
   lock stays untouched; this layer adds a native veil before WebView shows,
   and one window-security coordinator so Task 3 shield never clashes. */
function writeSaadSecurity() {
  const dir = path.join(JAVA_PKG_DIR, "security");
  ensureDir(dir);
  const controller = `package com.safaqatkitabiya.saad.security;

import android.app.Activity;
import android.os.Build;
import android.view.WindowManager;

/* Single coordinator for FLAG_SECURE + recents privacy (Task 11).
   Cloud shield (Task 3) and lock veil are independent inputs: FLAG_SECURE
   is applied while either is active and removed only when both are off,
   so local books and normal screens keep screenshots 100% allowed. */
public final class SaadWindowSecurityController {
    private SaadWindowSecurityController() {}
    private static volatile boolean cloudBookShieldActive = false;
    private static volatile boolean appLockScreenVisible = false;
    private static volatile boolean recentsPrivacyEnabled = false;

    public static boolean isCloudBookShieldActive() { return cloudBookShieldActive; }
    public static boolean isAppLockScreenVisible() { return appLockScreenVisible; }
    public static boolean isRecentsPrivacyEnabled() { return recentsPrivacyEnabled; }
    public static boolean flagSecureApplied(Activity a) {
        return a != null && (a.getWindow().getAttributes().flags
            & WindowManager.LayoutParams.FLAG_SECURE) != 0;
    }
    public static void setCloudBookShield(Activity a, boolean enabled) {
        cloudBookShieldActive = enabled; apply(a);
    }
    public static void setAppLockScreenVisible(Activity a, boolean visible) {
        appLockScreenVisible = visible; apply(a);
    }
    public static void setRecentsPrivacy(Activity a, boolean enabled) {
        recentsPrivacyEnabled = enabled; apply(a);
    }
    public static void apply(Activity a) {
        if (a == null) return;
        a.runOnUiThread(() -> {
            try {
                if (cloudBookShieldActive || appLockScreenVisible) {
                    a.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                } else {
                    a.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                }
                if (Build.VERSION.SDK_INT >= 33) {
                    // Hide recents preview without blocking in-app screenshots.
                    a.setRecentsScreenshotEnabled(!recentsPrivacyEnabled && !cloudBookShieldActive);
                }
            } catch (Exception ignored) {}
        });
    }
}
`;
  fs.writeFileSync(path.join(dir, "SaadWindowSecurityController.java"), controller, "utf8");

  const manager = `package com.safaqatkitabiya.saad.security;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSObject;
import com.safaqatkitabiya.saad.SaadNativePlugin;

/* Native lock veil + BiometricPrompt (Task 11). Prefs are native so the
   veil shows on cold start before WebView content, fully offline. Podcast
   service, lock-screen controls, Auto and widgets are never touched. */
public final class SaadBiometricLockManager {
    private SaadBiometricLockManager() {}
    public interface Callback { void onResult(boolean ok, String reason); }

    private static final String PREFS = "saad_security_prefs";
    private static View veil = null;
    private static View veilMedallion = null;
    private static TextView veilSubtitle = null;
    private static boolean promptShowing = false;
    private static long unlockCooldownUntilMs = 0;
    private static boolean suppressNextRelockOnce = false;
    private static long lastBackgroundElapsedMs = 0;

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
    public static boolean lockEnabled(Context ctx) {
        return prefs(ctx).getBoolean("biometricLockEnabled", false);
    }
    public static boolean recentsPrivacy(Context ctx) {
        return prefs(ctx).getBoolean("recentsPrivacyEnabled", false);
    }
    public static int relockTimeoutSec(Context ctx) {
        return prefs(ctx).getInt("relockTimeoutSec", 60);
    }
    public static boolean isCurrentlyLocked() {
        return SaadWindowSecurityController.isAppLockScreenVisible();
    }
    public static void suppressNextRelock() { suppressNextRelockOnce = true; }

    public static String hardwareStatus(Context ctx) {
        try {
            int st = BiometricManager.from(ctx).canAuthenticate(authenticators());
            if (st == BiometricManager.BIOMETRIC_SUCCESS) return "available";
            if (st == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) return "not_enrolled";
            if (st == BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE) return "no_hardware";
            return "unavailable";
        } catch (Exception e) { return "unavailable"; }
    }
    private static int authenticators() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return BiometricManager.Authenticators.BIOMETRIC_STRONG
                | BiometricManager.Authenticators.BIOMETRIC_WEAK
                | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
        }
        return BiometricManager.Authenticators.BIOMETRIC_STRONG
            | BiometricManager.Authenticators.BIOMETRIC_WEAK;
    }
    private static String str(Activity a, String name, String fallback) {
        try {
            int id = a.getResources().getIdentifier(name, "string", a.getPackageName());
            if (id != 0) return a.getString(id);
        } catch (Exception ignored) {}
        return fallback;
    }
    private static void event(String type) {
        JSObject d = new JSObject(); d.put("type", type);
        SaadNativePlugin.notifyNativeEvent(d);
    }

    public static void attach(Activity a) {
        SaadWindowSecurityController.setRecentsPrivacy(a, recentsPrivacy(a));
        if (!lockEnabled(a)) return;
        String hw = hardwareStatus(a);
        if ("not_enrolled".equals(hw) || "no_hardware".equals(hw)) {
            autoDisable(a); return;
        }
        showVeil(a, true);
        promptUnlock(a);
    }
    private static void autoDisable(Activity a) {
        prefs(a).edit().putBoolean("biometricLockEnabled", false).apply();
        hideVeil(a);
        event("biometricAutoDisabled");
    }
    public static void onPause(Activity a) {
        lastBackgroundElapsedMs = SystemClock.elapsedRealtime();
        // Pre-13 recents privacy: veil is what the system snapshots.
        if (recentsPrivacy(a) && Build.VERSION.SDK_INT < 33 && !isCurrentlyLocked()) {
            showVeil(a, false);
        }
    }
    public static void onResume(Activity a) {
        SaadWindowSecurityController.apply(a);
        if (suppressNextRelockOnce) {
            suppressNextRelockOnce = false;
            if (!isCurrentlyLocked()) hideVeil(a);
            return;
        }
        if (!lockEnabled(a)) { hideVeil(a); return; }
        if (isCurrentlyLocked()) return;
        long away = lastBackgroundElapsedMs == 0 ? 0
            : SystemClock.elapsedRealtime() - lastBackgroundElapsedMs;
        int timeout = relockTimeoutSec(a);
        if (lastBackgroundElapsedMs != 0 && (timeout == 0 || away >= timeout * 1000L)) {
            String hw = hardwareStatus(a);
            if ("not_enrolled".equals(hw) || "no_hardware".equals(hw)) { autoDisable(a); return; }
            showVeil(a, true);
            promptUnlock(a);
        } else {
            hideVeil(a);
        }
    }

    private static void showVeil(Activity a, boolean locked) {
        a.runOnUiThread(() -> {
            if (veil != null && veil.getParent() != null) {
                veil.setVisibility(View.VISIBLE);
            } else {
                boolean dark = (a.getResources().getConfiguration().uiMode
                    & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
                float d = a.getResources().getDisplayMetrics().density;
                FrameLayout root = new FrameLayout(a);
                GradientDrawable bg = new GradientDrawable(GradientDrawable.Orientation.TL_BR,
                    dark ? new int[]{Color.parseColor("#140E10"), Color.parseColor("#2A1218"), Color.parseColor("#1F1619")}
                         : new int[]{Color.parseColor("#FBF3EC"), Color.parseColor("#F7E3E6"), Color.parseColor("#FBF7F2")});
                root.setBackground(bg);
                root.setClickable(true); root.setFocusable(true); root.setFocusableInTouchMode(true);
                if (Build.VERSION.SDK_INT >= 16) {
                    View content = a.findViewById(android.R.id.content);
                    if (content != null) content.setImportantForAccessibility(
                        View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
                }
                LinearLayout card = new LinearLayout(a);
                card.setOrientation(LinearLayout.VERTICAL); card.setGravity(Gravity.CENTER);
                int pad = (int)(32*d); card.setPadding(pad,(int)(40*d),pad,(int)(32*d));
                GradientDrawable glass = new GradientDrawable();
                glass.setCornerRadius(36*d);
                glass.setColor(dark ? Color.argb(38,255,255,255) : Color.argb(150,255,255,255));
                glass.setStroke((int)(1*d), dark ? Color.argb(70,255,255,255) : Color.argb(90,196,50,75));
                card.setBackground(glass); card.setElevation(12*d);
                // Gemini Neon spec: one professional biometrics icon in a soft
                // circle with a calm pulsing halo (no app logo/icon), tappable.
                String garnet = dark ? "#EC6B7E" : "#7A1C2E";
                FrameLayout medallionWrap=new FrameLayout(a);
                View halo=new View(a);
                GradientDrawable haloRing=new GradientDrawable(); haloRing.setShape(GradientDrawable.OVAL);
                haloRing.setColor(Color.TRANSPARENT);
                haloRing.setStroke((int)(1.5f*d),Color.parseColor(garnet));
                halo.setBackground(haloRing); halo.setAlpha(0.35f);
                medallionWrap.addView(halo,new FrameLayout.LayoutParams((int)(152*d),(int)(152*d),Gravity.CENTER));
                FrameLayout medallion=new FrameLayout(a);
                GradientDrawable ring=new GradientDrawable(); ring.setShape(GradientDrawable.OVAL);
                ring.setColor(dark?Color.argb(45,196,50,75):Color.argb(24,122,28,46));
                ring.setStroke((int)(2*d),Color.parseColor(garnet));
                medallion.setBackground(ring); medallion.setClickable(true);
                medallion.setOnClickListener(v->promptUnlock(a));
                medallion.setOnTouchListener((v,ev)->{
                    if (ev.getAction()==MotionEvent.ACTION_DOWN) v.animate().scaleX(0.95f).scaleY(0.95f).setDuration(120).start();
                    else if (ev.getAction()==MotionEvent.ACTION_UP||ev.getAction()==MotionEvent.ACTION_CANCEL)
                        v.animate().scaleX(1f).scaleY(1f).setDuration(160).start();
                    return false;
                });
                ImageView bioIcon=new ImageView(a);
                int bioId=a.getResources().getIdentifier("fingerprint_dialog_fp_icon","drawable",a.getPackageName());
                if (bioId!=0) { bioIcon.setImageResource(bioId); bioIcon.setColorFilter(Color.parseColor(garnet)); }
                FrameLayout.LayoutParams ilp=new FrameLayout.LayoutParams((int)(68*d),(int)(68*d),Gravity.CENTER);
                medallion.addView(bioIcon,ilp);
                if (bioId==0) {
                    TextView finger=new TextView(a); finger.setText("\u25CE"); finger.setTextSize(52f);
                    finger.setTextColor(Color.parseColor(garnet)); finger.setGravity(Gravity.CENTER);
                    medallion.addView(finger,new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.MATCH_PARENT,Gravity.CENTER));
                }
                medallion.setContentDescription(str(a,"saad_lock_title","Locked with biometrics"));
                medallionWrap.addView(medallion,new FrameLayout.LayoutParams((int)(128*d),(int)(128*d),Gravity.CENTER));
                LinearLayout.LayoutParams mlp=new LinearLayout.LayoutParams((int)(156*d),(int)(156*d));
                card.addView(medallionWrap,mlp);
                veilMedallion=medallion;
                boolean reduceMotion=false;
                try { reduceMotion = Settings.Global.getFloat(a.getContentResolver(),
                    Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f; } catch (Exception ignored) {}
                if (!reduceMotion) pulseHalo(halo);
                TextView title=new TextView(a);
                title.setText(str(a,"saad_lock_title","Locked with biometrics")); title.setTextSize(22f);
                title.setTypeface(Typeface.DEFAULT_BOLD);
                title.setTextColor(Color.parseColor(dark?"#F5ECE6":"#211417")); title.setGravity(Gravity.CENTER);
                LinearLayout.LayoutParams tlp=new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.WRAP_CONTENT);
                tlp.topMargin=(int)(22*d); card.addView(title,tlp);
                TextView sub=new TextView(a);
                sub.setText(str(a,"saad_lock_subtitle","Tap the icon to unlock")); sub.setTextSize(14f);
                sub.setTextColor(Color.parseColor(dark?"#C9B8B2":"#6B565C")); sub.setGravity(Gravity.CENTER);
                LinearLayout.LayoutParams slp=new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.WRAP_CONTENT);
                slp.topMargin=(int)(8*d); card.addView(sub,slp);
                veilSubtitle=sub;
                FrameLayout.LayoutParams clp=new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.WRAP_CONTENT,Gravity.CENTER);
                int side=(int)(24*d); clp.leftMargin=side; clp.rightMargin=side;
                root.addView(card,clp);
                root.setAlpha(0f); root.animate().alpha(1f).setDuration(260).start();
                veil=root;
                View decor=a.getWindow().getDecorView();
                if (decor instanceof ViewGroup) ((ViewGroup)decor).addView(root,new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.MATCH_PARENT));
            }
            if (locked) {
                SaadWindowSecurityController.setAppLockScreenVisible(a, true);
                event("appLocked");
            }
        });
    }
    private static void hideVeil(Activity a) {
        a.runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT >= 16) {
                View content = a.findViewById(android.R.id.content);
                if (content != null) content.setImportantForAccessibility(
                    View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
            }
            if (veil != null) {
                View v = veil; veil = null;
                v.animate().alpha(0f).setDuration(180).withEndAction(() -> {
                    if (v.getParent() instanceof ViewGroup) ((ViewGroup) v.getParent()).removeView(v);
                }).start();
            }
            SaadWindowSecurityController.setAppLockScreenVisible(a, false);
        });
    }

    private static void pulseHalo(View halo) {
        halo.animate().scaleX(1.08f).scaleY(1.08f).alpha(0.75f).setDuration(1300)
            .withEndAction(() -> {
                if (veil == null) return;
                halo.animate().scaleX(0.97f).scaleY(0.97f).alpha(0.35f).setDuration(1300)
                    .withEndAction(() -> { if (veil != null) pulseHalo(halo); }).start();
            }).start();
    }

    public static void promptUnlock(Activity a) {
        if (promptShowing) return; // no duplicate taps while the system sheet is up
        if (SystemClock.elapsedRealtime() < unlockCooldownUntilMs) return;
        prompt(a, str(a, "saad_lock_title", "Locked with biometrics"),
            str(a, "saad_lock_subtitle", "Verify to continue"), (ok, reason) -> {
                if (ok) {
                    try {
                        a.getWindow().getDecorView().performHapticFeedback(
                            Build.VERSION.SDK_INT >= 30
                                ? HapticFeedbackConstants.CONFIRM
                                : HapticFeedbackConstants.VIRTUAL_KEY);
                    } catch (Exception ignored) {}
                    hideVeil(a);
                    event("appUnlocked");
                }
                // Cancel/failure: veil stays, error shake + short cooldown,
                // then tapping the icon retries.
                unlockCooldownUntilMs = SystemClock.elapsedRealtime() + 1200;
                a.runOnUiThread(() -> {
                    if (veilSubtitle != null) veilSubtitle.setText(
                        str(a, "saad_lock_retry", "Verification did not complete \u2014 tap the icon to try again"));
                    if (veilMedallion != null) {
                        veilMedallion.setAlpha(0.55f);
                        veilMedallion.animate().translationX(14f).setDuration(70)
                            .withEndAction(() -> veilMedallion.animate().translationX(-10f).setDuration(70)
                            .withEndAction(() -> veilMedallion.animate().translationX(0f).setDuration(70).start()).start()).start();
                        veilMedallion.postDelayed(() -> {
                            if (veilMedallion != null) veilMedallion.setAlpha(1f);
                            if (veilSubtitle != null) veilSubtitle.setText(
                                str(a, "saad_lock_subtitle", "Tap the icon to unlock"));
                        }, 1200);
                    }
                });
            });
    }
    public static void prompt(Activity a, String title, String subtitle, Callback cb) {
        if (!(a instanceof FragmentActivity)) { cb.onResult(false, "unavailable"); return; }
        if (promptShowing) { cb.onResult(false, "busy"); return; }
        String hw = hardwareStatus(a);
        if (!"available".equals(hw)) { cb.onResult(false, hw); return; }
        a.runOnUiThread(() -> {
            try {
                promptShowing = true;
                BiometricPrompt prompt = new BiometricPrompt((FragmentActivity) a,
                    ContextCompat.getMainExecutor(a),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override public void onAuthenticationSucceeded(
                                @NonNull BiometricPrompt.AuthenticationResult result) {
                            promptShowing = false; cb.onResult(true, "");
                        }
                        @Override public void onAuthenticationError(int code, @NonNull CharSequence err) {
                            promptShowing = false;
                            if (code == BiometricPrompt.ERROR_NO_BIOMETRICS
                                    || code == BiometricPrompt.ERROR_HW_NOT_PRESENT) {
                                if (lockEnabled(a)) autoDisable(a);
                                cb.onResult(false, "not_enrolled");
                            } else cb.onResult(false, "canceled");
                        }
                        @Override public void onAuthenticationFailed() {}
                    });
                BiometricPrompt.PromptInfo.Builder info = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(title).setSubtitle(subtitle);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    // DEVICE_CREDENTIAL forbids a negative button (crash otherwise).
                    info.setAllowedAuthenticators(authenticators());
                } else if (Build.VERSION.SDK_INT == Build.VERSION_CODES.Q) {
                    // API 29 biometric 1.1.0 throws IllegalArgumentException if both are set.
                    info.setDeviceCredentialAllowed(true);
                } else {
                    info.setAllowedAuthenticators(authenticators());
                    info.setNegativeButtonText(str(a, "saad_lock_cancel", "Cancel"));
                }
                prompt.authenticate(info.build());
            } catch (Exception e) {
                promptShowing = false; cb.onResult(false, "unavailable");
            }
        });
    }

    public static void setBiometricLock(Activity a, boolean enabled, Callback cb) {
        // Ownership proof first, for enabling and disabling alike.
        prompt(a, str(a, enabled ? "saad_lock_enable_title" : "saad_lock_disable_title",
                enabled ? "Confirm to enable SAAD lock" : "Confirm to disable SAAD lock"),
            str(a, "saad_lock_subtitle", "Verify to continue"), (ok, reason) -> {
                if (!ok) { cb.onResult(false, reason); return; }
                SharedPreferences.Editor ed = prefs(a).edit()
                    .putBoolean("biometricLockEnabled", enabled);
                if (enabled && !prefs(a).contains("recentsPrivacyEnabled")) {
                    ed.putBoolean("recentsPrivacyEnabled", true);
                }
                ed.apply();
                SaadWindowSecurityController.setRecentsPrivacy(a, recentsPrivacy(a));
                if (!enabled) hideVeil(a);
                cb.onResult(true, "");
            });
    }
    public static void setRecentsPrivacy(Activity a, boolean enabled) {
        prefs(a).edit().putBoolean("recentsPrivacyEnabled", enabled).apply();
        SaadWindowSecurityController.setRecentsPrivacy(a, enabled);
    }
    public static void setRelockTimeout(Activity a, int seconds) {
        int v = (seconds == 0 || seconds == 60 || seconds == 300 || seconds == 900) ? seconds : 60;
        prefs(a).edit().putInt("relockTimeoutSec", v).apply();
    }
    public static void lockNow(Activity a) {
        if (!lockEnabled(a)) return;
        showVeil(a, true);
        promptUnlock(a);
    }
    public static boolean openEnrollmentSettings(Activity a) {
        suppressNextRelockOnce = true;
        String[] actions = Build.VERSION.SDK_INT >= 30
            ? new String[]{Settings.ACTION_BIOMETRIC_ENROLL, Settings.ACTION_SECURITY_SETTINGS}
            : new String[]{Settings.ACTION_SECURITY_SETTINGS};
        for (String action : actions) {
            try { a.startActivity(new Intent(action)); return true; }
            catch (Exception ignored) {}
        }
        return false;
    }
}
`;
  fs.writeFileSync(path.join(dir, "SaadBiometricLockManager.java"), manager, "utf8");
  console.log("[SAAD Android] Task 11 security layer written.");
}

function writeSaadNativePlugin() {
  ensureDir(JAVA_PKG_DIR);

  const javaCode = `package com.safaqatkitabiya.saad;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Base64;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.WindowManager;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;
import androidx.appcompat.app.AppCompatDelegate;
import androidx.core.os.LocaleListCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.annotation.ActivityCallback;
import androidx.activity.result.ActivityResult;
import com.google.android.gms.auth.api.identity.AuthorizationClient;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.common.api.Scope;
import com.google.firebase.messaging.FirebaseMessaging;
import android.content.ComponentName;
import android.os.Handler;
import android.os.Looper;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.common.util.concurrent.MoreExecutors;
import com.safaqatkitabiya.saad.media.SaadCast;
import com.safaqatkitabiya.saad.media.SaadMediaSessionService;
import com.safaqatkitabiya.saad.downloads.SaadDownloadActionReceiver;
import com.safaqatkitabiya.saad.downloads.SaadDownloadStore;
import com.safaqatkitabiya.saad.downloads.SaadDownloadWorker;
import com.safaqatkitabiya.saad.downloads.SaadNotificationChannels;
import com.safaqatkitabiya.saad.reminders.SaadReminderScheduler;
import com.safaqatkitabiya.saad.security.SaadBiometricLockManager;
import com.safaqatkitabiya.saad.security.SaadWindowSecurityController;
import com.safaqatkitabiya.saad.system.SaadQuickSettingsTileService;
import com.safaqatkitabiya.saad.widgets.SaadWidgetDataStore;
import android.app.StatusBarManager;
import android.graphics.drawable.Icon;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.credentials.CredentialManager;
import androidx.credentials.CreatePublicKeyCredentialRequest;
import androidx.credentials.CreatePublicKeyCredentialResponse;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetPublicKeyCredentialOption;
import androidx.credentials.PublicKeyCredential;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Locale;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

@CapacitorPlugin(
    name = "SaadNative",
    permissions = {
        @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone"),
        @Permission(strings = {
            Manifest.permission.ACCESS_COARSE_LOCATION,
            Manifest.permission.ACCESS_FINE_LOCATION
        }, alias = "location"),
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
    }
)
public class SaadNativePlugin extends Plugin {

    private static final long MAX_IMPORT_BYTES = 250L * 1024 * 1024; // Task 5: streamed to private storage, never RAM/base64
    private static volatile SaadNativePlugin activeInstance = null;
    private static volatile JSObject pendingFilePayload = null;
    /* Task 6: pending deep link (cold start) + dynamic shortcut state */
    private static volatile JSObject pendingDeepLink = null;
    private static volatile JSObject pendingProcessText = null; // Task 12
    /* Ext-03: Drive auth resolution + SAF picker state */
    public static final int DRIVE_AUTH_REQUEST_CODE = 7311;
    private static volatile PluginCall pendingDriveAuthCall = null;
    private static volatile JSObject pendingNotificationTarget = null;
    private static final String ACTION_OPEN_NOTIFICATION = "com.safaqatkitabiya.saad.OPEN_NOTIFICATION";
    private static final String EXTRA_NOTIF_ROUTE = "saad_notif_route";
    private static final String EXTRA_NOTIF_LINK = "saad_notif_link";
    private static final String EXTRA_NOTIF_ID = "saad_notif_id";
    private static final int RICH_NOTIF_ID_BASE = 20000;
    private static final int MAX_NOTIF_IMAGE_BYTES = 4 * 1024 * 1024;
    private static final int MAX_NOTIF_IMAGE_DIM = 1024;
    private static final AtomicInteger richNotifSeq = new AtomicInteger(0);
    private static final ExecutorService richNotifExecutor = Executors.newSingleThreadExecutor();
    private static volatile String lastDeepLinkUrl = "";
    private static final java.util.List<JSObject> dynamicShortcutState =
        java.util.Collections.synchronizedList(new java.util.ArrayList<>());
    private static volatile boolean cloudShieldActive = false;
    private static volatile String cloudShieldBookId = "";
    private java.util.function.Consumer<Integer> recordingCallback = null;
    public static boolean isCloudShieldActive() { return cloudShieldActive; }
    /* Task 4 reader ergonomics desired-state (restored on resume, released on pause).
       Only FLAG_KEEP_SCREEN_ON / brightness / immersive are touched here;
       FLAG_SECURE (Task 3) is never cleared by this layer. */
    private static volatile boolean volumeNavActive = false;
    private static volatile boolean keepScreenOnDesired = false;
    private static volatile boolean immersiveDesired = false;
    private static volatile String brightnessMode = "system";
    private static volatile float brightnessValue = 0.7f;
    private static volatile long lastVolumeKeyMs = 0;
    public static boolean isVolumeNavActive() { return volumeNavActive; }
    public static boolean acceptVolumeKey() {
        long now = System.currentTimeMillis();
        if (now - lastVolumeKeyMs < 140) return false;
        lastVolumeKeyMs = now; return true;
    }

    @Override
    public void load() {
        super.load();
        activeInstance = this;
        SaadNotificationChannels.ensure(getContext());
        JSObject data = new JSObject();
        data.put("type", "appStateChanged");
        data.put("state", "loaded");
        data.put("isDarkModeSystem", isDarkModeSystem());
        notifyListeners("nativeEvent", data);
    }


    /* Ahmed 2026-12-22: logout returns the app to brand-new. Erase every
       native trace of the account: downloaded/imported files, widget and
       auto snapshots, reminder/security/drive prefs, WorkManager chains
       and dynamic shortcuts. Web storage is wiped by logout-wipe.js. */
    @PluginMethod
    public void wipeAccountData(PluginCall call) {
        new Thread(() -> {
            try {
                android.content.Context ctx = getContext();
                /* Silence first: no podcast sound may survive logout.
                   Stop Media3, its foreground notification, then wipe. */
                try { SaadMediaSessionService.stopPlaybackAndSelf(); } catch (Exception ignored) {}
                try { ctx.stopService(new android.content.Intent(ctx, SaadMediaSessionService.class)); } catch (Exception ignored) {}
                try { NotificationManagerCompat.from(ctx).cancelAll(); } catch (Exception ignored) {}
                String[] dirs = { "local_books", "saad_cloud_offline", "saad_podcast_offline", "share" };
                for (String d : dirs) deleteRecursively(new File(ctx.getFilesDir(), d));
                deleteRecursively(ctx.getCacheDir());
                String[] files = { "saad_widgets_snapshot.json", "saad_widgets_snapshot.json.tmp", "saad_widget_stats.json" };
                for (String f : files) { try { new File(ctx.getFilesDir(), f).delete(); } catch (Exception ignored) {} }
                String[] prefs = { "saad_widgets", "saad_widget_prefs", "saad_auto_catalog",
                    "saad_drive_backup", "saad_reminder_prefs", "saad_security_prefs",
                    "saad_system_touches_prefs", "saad_crash_diag" };
                for (String name : prefs) {
                    try { ctx.getSharedPreferences(name, android.content.Context.MODE_PRIVATE).edit().clear().apply(); }
                    catch (Exception ignored) {}
                }
                try { WorkManager.getInstance(ctx).cancelAllWork(); } catch (Exception ignored) {}
                try {
                    android.content.pm.ShortcutManager sm =
                        (android.content.pm.ShortcutManager) ctx.getSystemService(android.content.Context.SHORTCUT_SERVICE);
                    if (sm != null) sm.removeAllDynamicShortcuts();
                } catch (Exception ignored) {}
                dynamicShortcutState.clear();
                /* Widget + Quick Settings tile now read the wiped snapshot. */
                try { SaadWidgetDataStore.updateAll(ctx); } catch (Exception ignored) {}
                try { SaadQuickSettingsTileService.refresh(ctx); } catch (Exception ignored) {}
                JSObject ret = new JSObject();
                ret.put("wiped", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("wipe failed: " + e.getMessage());
            }
        }).start();
    }

    private static void deleteRecursively(File f) {
        try {
            if (f == null || !f.exists()) return;
            if (f.isDirectory()) {
                File[] kids = f.listFiles();
                if (kids != null) for (File k : kids) deleteRecursively(k);
            }
            f.delete();
        } catch (Exception ignored) {}
    }

    /* Passkey via Android Credential Manager: the system sheet offers
       Google Password Manager, Samsung Pass/Wallet and other providers.
       RP app.safaqatkitabiya.com + assetlinks get_login_creds. WebView
       WebAuthn (origin localhost) can never do this. */
    @PluginMethod
    public void passkeyCreate(PluginCall call) {
        String requestJson = call.getString("requestJson", "");
        if (requestJson == null || requestJson.isEmpty()) { call.reject("requestJson required"); return; }
        try {
            CredentialManager cm = CredentialManager.create(getContext());
            CreatePublicKeyCredentialRequest req = new CreatePublicKeyCredentialRequest(requestJson);
            cm.createCredentialAsync(getActivity(), req, null,
                MoreExecutors.directExecutor(),
                new androidx.credentials.CredentialManagerCallback<
                    androidx.credentials.CreateCredentialResponse,
                    androidx.credentials.exceptions.CreateCredentialException>() {
                    @Override public void onResult(androidx.credentials.CreateCredentialResponse result) {
                        try {
                            CreatePublicKeyCredentialResponse pk = (CreatePublicKeyCredentialResponse) result;
                            JSObject ret = new JSObject();
                            ret.put("responseJson", pk.getRegistrationResponseJson());
                            call.resolve(ret);
                        } catch (Exception e) { call.reject("passkey create: " + e.getMessage()); }
                    }
                    @Override public void onError(androidx.credentials.exceptions.CreateCredentialException e) {
                        call.reject("passkey create: " + e.getMessage());
                    }
                });
        } catch (Exception e) { call.reject("passkey create: " + e.getMessage()); }
    }

    @PluginMethod
    public void passkeyGet(PluginCall call) {
        String requestJson = call.getString("requestJson", "");
        if (requestJson == null || requestJson.isEmpty()) { call.reject("requestJson required"); return; }
        try {
            CredentialManager cm = CredentialManager.create(getContext());
            GetCredentialRequest req = new GetCredentialRequest.Builder()
                .addCredentialOption(new GetPublicKeyCredentialOption(requestJson))
                .build();
            cm.getCredentialAsync(getActivity(), req, null,
                MoreExecutors.directExecutor(),
                new androidx.credentials.CredentialManagerCallback<
                    androidx.credentials.GetCredentialResponse,
                    androidx.credentials.exceptions.GetCredentialException>() {
                    @Override public void onResult(androidx.credentials.GetCredentialResponse result) {
                        try {
                            PublicKeyCredential pk = (PublicKeyCredential) result.getCredential();
                            JSObject ret = new JSObject();
                            ret.put("responseJson", pk.getAuthenticationResponseJson());
                            call.resolve(ret);
                        } catch (Exception e) { call.reject("passkey get: " + e.getMessage()); }
                    }
                    @Override public void onError(androidx.credentials.exceptions.GetCredentialException e) {
                        call.reject("passkey get: " + e.getMessage());
                    }
                });
        } catch (Exception e) { call.reject("passkey get: " + e.getMessage()); }
    }

    private boolean isDarkModeSystem() {
        try {
            int mode = getContext().getResources().getConfiguration().uiMode
                    & Configuration.UI_MODE_NIGHT_MASK;
            return mode == Configuration.UI_MODE_NIGHT_YES;
        } catch (Exception e) {
            return false;
        }
    }

    /* Core bridge (Task 1/12): liveness + real device capabilities. */
    @PluginMethod
    public void ping(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("alive", true);
        ret.put("timestamp", System.currentTimeMillis());
        ret.put("bridgeVersion", "1.0.0");
        call.resolve(ret);
    }

    @PluginMethod
    public void getEnvironmentInfo(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageInfo info = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            boolean biometrics = false;
            try {
                biometrics = BiometricManager.from(ctx)
                        .canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK)
                        != BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE;
            } catch (Exception ignored) {}
            JSObject ret = new JSObject();
            ret.put("sdkInt", Build.VERSION.SDK_INT);
            ret.put("manufacturer", Build.MANUFACTURER);
            ret.put("model", Build.MODEL);
            ret.put("appVersionName", info.versionName);
            ret.put("appVersionCode", Build.VERSION.SDK_INT >= 28
                    ? info.getLongVersionCode() : info.versionCode);
            ret.put("isDarkModeSystem", isDarkModeSystem());
            ret.put("hasBiometricsHardware", biometrics);
            ret.put("isEdgeToEdgeSupported", Build.VERSION.SDK_INT >= 35);
            ret.put("packageName", ctx.getPackageName());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("getEnvironmentInfo failed: " + e.getMessage());
        }
    }


    /* Task 2/12 native feel: haptics, system bars, splash ready, exit. */
    public static void notifyNativeEvent(JSObject data) {
        SaadNativePlugin inst = activeInstance;
        if (inst != null) inst.notifyListeners("nativeEvent", data);
    }
    @PluginMethod
    public void notifyAppReady(PluginCall call) { MainActivity.markAppReady(); call.resolve(); }
    @PluginMethod
    public void exitApp(PluginCall call) {
        Activity a = getActivity();
        if (a != null) a.runOnUiThread(() -> a.moveTaskToBack(true));
        call.resolve();
    }
    @PluginMethod
    public void triggerHaptic(PluginCall call) {
        String style = call.getString("style", "selection");
        Activity a = getActivity();
        if (a == null) { call.resolve(); return; }
        int enabled = Settings.System.getInt(a.getContentResolver(), Settings.System.HAPTIC_FEEDBACK_ENABLED, 1);
        if (enabled == 0) { call.resolve(); return; }
        final int constant = "success".equals(style)
            ? (Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.VIRTUAL_KEY)
            : "warning".equals(style)
            ? (Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.REJECT : HapticFeedbackConstants.LONG_PRESS)
            : "impact_light".equals(style) ? HapticFeedbackConstants.VIRTUAL_KEY
            : HapticFeedbackConstants.CLOCK_TICK;
        View decor = a.getWindow().getDecorView();
        a.runOnUiThread(() -> decor.performHapticFeedback(constant));
        call.resolve();
    }
    @PluginMethod
    public void setSystemBarsAppearance(PluginCall call) {
        boolean dark = Boolean.TRUE.equals(call.getBoolean("isDarkTheme", true));
        Activity a = getActivity();
        if (a != null) a.runOnUiThread(() -> {
            WindowInsetsControllerCompat c = new WindowInsetsControllerCompat(a.getWindow(), a.getWindow().getDecorView());
            c.setAppearanceLightStatusBars(!dark);
            c.setAppearanceLightNavigationBars(!dark);
        });
        call.resolve();
    }

    /* Native voice search. Android WebView has no reliable
       webkitSpeechRecognition and RECORD_AUDIO was not declared, so the
       old web path could kill the app on tap. This uses the real Android
       SpeechRecognizer and asks for the microphone only on user action. */
    private SpeechRecognizer speechRecognizer = null;
    private PluginCall pendingSpeechCall = null;
    private String lastSpeechTranscript = "";

    @PluginMethod
    public void startSpeechRecognition(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "speechPermissionCallback");
            return;
        }
        beginSpeechRecognition(call);
    }

    @PermissionCallback
    private void speechPermissionCallback(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            beginSpeechRecognition(call);
        } else {
            call.reject("Microphone permission denied", "PERMISSION_DENIED");
        }
    }

    private void beginSpeechRecognition(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable", "SERVICE_UNAVAILABLE");
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
                    call.reject("Speech recognition unavailable", "SERVICE_UNAVAILABLE");
                    return;
                }
                cancelSpeechRecognitionLocked(false);
                pendingSpeechCall = call;
                lastSpeechTranscript = "";
                String lang = call.getString("lang", "ar-YE");
                if (lang == null || lang.trim().isEmpty()) lang = "ar-YE";
                speechRecognizer = SpeechRecognizer.createSpeechRecognizer(getContext());
                speechRecognizer.setRecognitionListener(new RecognitionListener() {
                    @Override public void onReadyForSpeech(Bundle params) {
                        JSObject data = new JSObject();
                        data.put("type", "ready");
                        notifyListeners("speechRecognition", data);
                    }
                    @Override public void onBeginningOfSpeech() {
                        JSObject data = new JSObject();
                        data.put("type", "speechstart");
                        notifyListeners("speechRecognition", data);
                    }
                    @Override public void onRmsChanged(float rmsdB) {
                        JSObject data = new JSObject();
                        data.put("type", "rms");
                        data.put("level", Math.max(0.0, Math.min(1.0, (rmsdB + 2.0) / 12.0)));
                        notifyListeners("speechRecognition", data);
                    }
                    @Override public void onBufferReceived(byte[] buffer) {}
                    @Override public void onEndOfSpeech() {
                        JSObject data = new JSObject();
                        data.put("type", "speechend");
                        notifyListeners("speechRecognition", data);
                    }
                    @Override public void onError(int error) {
                        String code;
                        switch (error) {
                            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                                code = "PERMISSION_DENIED"; break;
                            case SpeechRecognizer.ERROR_NO_MATCH:
                                code = "NO_MATCH"; break;
                            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                                code = "NO_SPEECH"; break;
                            case SpeechRecognizer.ERROR_NETWORK:
                            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                                code = "NETWORK"; break;
                            case SpeechRecognizer.ERROR_AUDIO:
                                code = "AUDIO_CAPTURE"; break;
                            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                                code = "RECOGNIZER_BUSY"; break;
                            case SpeechRecognizer.ERROR_SERVER:
                            case SpeechRecognizer.ERROR_SERVER_DISCONNECTED:
                                code = "SERVICE_UNAVAILABLE"; break;
                            default:
                                if (Build.VERSION.SDK_INT >= 33
                                        && error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED) {
                                    code = "LANGUAGE_NOT_SUPPORTED";
                                } else if (Build.VERSION.SDK_INT >= 33
                                        && error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE) {
                                    code = "LANGUAGE_UNAVAILABLE";
                                } else {
                                    code = "RECOGNITION_ERROR";
                                }
                        }
                        finishSpeechWithError(code, "Speech recognition error " + error);
                    }
                    @Override public void onResults(Bundle results) {
                        ArrayList<String> matches = results == null ? null
                            : results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                        finishSpeechWithResults(matches);
                    }
                    @Override public void onPartialResults(Bundle partialResults) {
                        ArrayList<String> matches = partialResults == null ? null
                            : partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                        if (matches != null && !matches.isEmpty()
                                && matches.get(0) != null && !matches.get(0).trim().isEmpty()) {
                            lastSpeechTranscript = matches.get(0).trim();
                            JSObject data = new JSObject();
                            data.put("type", "partial");
                            data.put("transcript", lastSpeechTranscript);
                            notifyListeners("speechRecognition", data);
                        }
                    }
                    @Override public void onEvent(int eventType, Bundle params) {}
                });
                Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                        RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang);
                intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3);
                intent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE,
                        getContext().getPackageName());
                speechRecognizer.startListening(intent);
            } catch (SecurityException e) {
                finishSpeechWithError("PERMISSION_DENIED", e.getMessage());
            } catch (Exception e) {
                finishSpeechWithError("SERVICE_UNAVAILABLE", e.getMessage());
            }
        });
    }

    private void finishSpeechWithResults(ArrayList<String> matches) {
        PluginCall call = pendingSpeechCall;
        String transcript = matches != null && !matches.isEmpty() && matches.get(0) != null
                ? matches.get(0).trim() : lastSpeechTranscript;
        cancelSpeechRecognitionLocked(false);
        if (call == null) return;
        JSObject ret = new JSObject();
        ret.put("transcript", transcript == null ? "" : transcript);
        JSArray alternatives = new JSArray();
        if (matches != null) {
            for (String match : matches) if (match != null) alternatives.put(match);
        }
        ret.put("alternatives", alternatives);
        call.resolve(ret);
    }

    private void finishSpeechWithError(String code, String message) {
        PluginCall call = pendingSpeechCall;
        String transcript = lastSpeechTranscript;
        cancelSpeechRecognitionLocked(false);
        if (call == null) return;
        // A stop after partial speech still gives the user their words.
        if (("NO_MATCH".equals(code) || "NO_SPEECH".equals(code))
                && transcript != null && !transcript.trim().isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("transcript", transcript.trim());
            call.resolve(ret);
            return;
        }
        call.reject(message == null ? code : message, code);
    }

    private void cancelSpeechRecognitionLocked(boolean rejectPending) {
        PluginCall call = pendingSpeechCall;
        pendingSpeechCall = null;
        if (speechRecognizer != null) {
            try { speechRecognizer.cancel(); } catch (Exception ignored) {}
            try { speechRecognizer.destroy(); } catch (Exception ignored) {}
            speechRecognizer = null;
        }
        if (rejectPending && call != null) {
            call.reject("Speech recognition cancelled", "ABORTED");
        }
    }

    @PluginMethod
    public void stopSpeechRecognition(PluginCall call) {
        Activity activity = getActivity();
        Runnable stop = () -> {
            if (speechRecognizer != null && pendingSpeechCall != null) {
                try { speechRecognizer.stopListening(); } catch (Exception ignored) {}
            }
            JSObject ret = new JSObject();
            ret.put("stopped", true);
            call.resolve(ret);
        };
        if (activity != null) activity.runOnUiThread(stop); else stop.run();
    }

    /* Android per-app language (languages step 1): real AppCompatDelegate
       integration, no stubs. mode "system" = empty locale list. */
    private String lastKnownAppLocale = null;

    private JSObject appLocaleInfo() {
        LocaleListCompat appLocales = AppCompatDelegate.getApplicationLocales();
        Locale system = Locale.getDefault();
        String systemTag = system.toLanguageTag();
        boolean systemMode = appLocales.isEmpty();
        String active = systemMode ? systemTag : appLocales.get(0).toLanguageTag();
        JSObject ret = new JSObject();
        ret.put("mode", systemMode ? "system" : "explicit");
        ret.put("activeLocale", active);
        ret.put("systemLocale", systemTag);
        ret.put("isRtl", "ar".equals(new Locale(active.split("-")[0]).getLanguage()));
        ret.put("supportsSystemPerAppSettings", Build.VERSION.SDK_INT >= 33);
        return ret;
    }

    @PluginMethod
    public void getAppLocale(PluginCall call) {
        try {
            JSObject ret = appLocaleInfo();
            lastKnownAppLocale = ret.getString("activeLocale");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("getAppLocale failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void setAppLocale(PluginCall call) {
        String locale = call.getString("locale", "system");
        Activity activity = getActivity();
        Runnable apply = () -> {
            try {
                if (locale == null || "system".equals(locale)) {
                    AppCompatDelegate.setApplicationLocales(LocaleListCompat.getEmptyLocaleList());
                } else {
                    AppCompatDelegate.setApplicationLocales(
                            LocaleListCompat.forLanguageTags(locale));
                }
                JSObject ret = appLocaleInfo();
                lastKnownAppLocale = ret.getString("activeLocale");
                JSObject data = new JSObject();
                data.put("type", "localeChanged");
                data.put("activeLocale", ret.getString("activeLocale"));
                data.put("mode", ret.getString("mode"));
                notifyListeners("nativeEvent", data);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("setAppLocale failed: " + e.getMessage());
            }
        };
        if (activity != null) activity.runOnUiThread(apply); else apply.run();
    }

    @PluginMethod
    public void openSystemAppLanguageSettings(PluginCall call) {
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT < 33) {
            ret.put("opened", false);
            ret.put("reason", "requires Android 13+");
            call.resolve(ret);
            return;
        }
        try {
            Intent intent = new Intent(Settings.ACTION_APP_LOCALE_SETTINGS);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            ret.put("opened", false);
            ret.put("reason", e.getMessage());
            call.resolve(ret);
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        appForeground = true;
        if (podcastController != null) {
            emitPodcastState();
            podcastTickHandler.removeCallbacks(podcastTick);
            podcastTickHandler.post(podcastTick);
        }
        applyErgonomicsOnResume();
        JSObject data = new JSObject();
        data.put("type", "appStateChanged");
        data.put("state", "resumed");
        data.put("isDarkModeSystem", isDarkModeSystem());
        notifyListeners("nativeEvent", data);
        try {
            JSObject info = appLocaleInfo();
            String active = info.getString("activeLocale");
            if (lastKnownAppLocale != null && active != null
                    && !active.equals(lastKnownAppLocale)) {
                JSObject localeData = new JSObject();
                localeData.put("type", "localeChanged");
                localeData.put("activeLocale", active);
                localeData.put("mode", info.getString("mode"));
                notifyListeners("nativeEvent", localeData);
            }
            lastKnownAppLocale = active;
        } catch (Exception ignored) {}
    }

    @Override
    protected void handleOnPause() {
        appForeground = false;
        podcastTickHandler.removeCallbacks(podcastTick);
        releaseErgonomicsOnPause();
        cancelSpeechRecognitionLocked(true);
        JSObject data = new JSObject();
        data.put("type", "appStateChanged");
        data.put("state", "paused");
        notifyListeners("nativeEvent", data);
        super.handleOnPause();
    }

    @Override
    protected void handleOnDestroy() {
        cancelSpeechRecognitionLocked(true);
        try {
            Activity a = getActivity();
            if (Build.VERSION.SDK_INT >= 35 && a != null && recordingCallback != null) {
                WindowManager wm = (WindowManager) a.getSystemService(Context.WINDOW_SERVICE);
                if (wm != null) wm.removeScreenRecordingCallback(recordingCallback);
                recordingCallback = null;
            }
        } catch (Exception ignored) {}
        try { SaadCast.setListener(getContext(), null); } catch (Exception ignored) {}
        try {
            if (podcastControllerFuture != null) {
                MediaController.releaseFuture(podcastControllerFuture);
                podcastControllerFuture = null;
            }
            podcastController = null;
        } catch (Exception ignored) {}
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
        applyContentShield(Boolean.TRUE.equals(call.getBoolean("enabled", false)), call.getString("bookId", ""), call);
    }
    @PluginMethod public void enableContentShield(PluginCall call) { applyContentShield(true, call.getString("bookId", ""), call); }
    @PluginMethod public void disableContentShield(PluginCall call) { applyContentShield(false, "", call); }
    @PluginMethod public void getContentShieldStatus(PluginCall call) {
        Activity a=getActivity(); JSObject r=new JSObject();
        boolean secure=a!=null && (a.getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE)!=0;
        r.put("flagSecureApplied",secure); r.put("secure",secure);
        r.put("isCloudShieldActive",cloudShieldActive); r.put("contentCaptureBlocked",cloudShieldActive);
        r.put("bookId",cloudShieldBookId); r.put("sdkInt",Build.VERSION.SDK_INT); r.put("appLockScreenVisible",SaadWindowSecurityController.isAppLockScreenVisible()); r.put("recentsPrivacyEnabled",SaadWindowSecurityController.isRecentsPrivacyEnabled()); call.resolve(r);
    }
    private void applyContentShield(boolean enabled, String bookId, PluginCall call) {
        Activity activity=getActivity();
        if(activity==null){call.reject("Activity unavailable");return;}
        activity.runOnUiThread(() -> {
            try {
                // Task 11: one coordinator; disabling shield never drops
                // FLAG_SECURE while the lock veil is visible, and vice versa.
                SaadWindowSecurityController.setCloudBookShield(activity, enabled);
                View decor=activity.getWindow().getDecorView();
                View web=null; try{web=getBridge().getWebView();}catch(Exception ignored){}
                for(View v:new View[]{decor,web}){ if(v==null) continue;
                    if(Build.VERSION.SDK_INT>=29) v.setImportantForContentCapture(enabled?View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS:View.IMPORTANT_FOR_CONTENT_CAPTURE_AUTO);
                    if(Build.VERSION.SDK_INT>=26) v.setImportantForAutofill(enabled?View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS:View.IMPORTANT_FOR_AUTOFILL_AUTO);
                }
                cloudShieldActive=enabled; cloudShieldBookId=enabled&&bookId!=null?bookId:"";
                updateRecordingCallback(activity,enabled);
                boolean secure=(activity.getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE)!=0;
                boolean expected=enabled || SaadWindowSecurityController.isAppLockScreenVisible();
                if(secure!=expected){call.reject("FLAG_SECURE state mismatch");return;}
                JSObject r=new JSObject(); r.put("enabled",enabled); r.put("secure",secure);
                r.put("flagSecureApplied",secure); r.put("isCloudShieldActive",cloudShieldActive);
                r.put("contentCaptureBlocked",enabled); r.put("bookId",cloudShieldBookId); r.put("sdkInt",Build.VERSION.SDK_INT);
                call.resolve(r);
            } catch(Exception e){ call.reject("Content shield failed: "+e.getMessage()); }
        });
    }
    private void updateRecordingCallback(Activity activity, boolean enabled){
        if(Build.VERSION.SDK_INT<35) return;
        try{
            WindowManager wm=(WindowManager)activity.getSystemService(Context.WINDOW_SERVICE);
            if(recordingCallback!=null){ wm.removeScreenRecordingCallback(recordingCallback); recordingCallback=null; }
            if(enabled){
                recordingCallback=state->{ JSObject d=new JSObject(); d.put("type","shieldRecordingDetected");
                    d.put("active",state!=null && state==WindowManager.SCREEN_RECORDING_STATE_VISIBLE); notifyListeners("nativeEvent",d); };
                wm.addScreenRecordingCallback(activity.getMainExecutor(),recordingCallback);
            }
        }catch(Exception ignored){}
    }

    /* ------------------------------------------------------------------------
     * 1ب. استدعاء Google Play Protect الحقيقي بالنظام
     * يفتح شاشة Play Protect الرسمية في خدمات Google Play حيث زر «فحص».
     * لا توجد واجهة عامة لبدء الفحص نفسه برمجياً؛ الاستدعاء الرسمي هو فتح
     * شاشته، مع بدائل نظامية عند غياب خدمات Google.
     * ---------------------------------------------------------------------- */
    @PluginMethod
    public void openPlayProtect(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }
        activity.runOnUiThread(() -> {
            String[][] candidates = {
                {"com.google.android.gms",
                 "com.google.android.gms.security.settings.VerifyAppsSettingsActivity",
                 "play-protect"},
                {"com.android.vending",
                 "com.google.android.finsky.activities.MainActivity",
                 "play-store"}
            };
            for (String[] c : candidates) {
                try {
                    Intent intent = new Intent();
                    intent.setComponent(new android.content.ComponentName(c[0], c[1]));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    activity.startActivity(intent);
                    JSObject ret = new JSObject();
                    ret.put("opened", true);
                    ret.put("via", c[2]);
                    call.resolve(ret);
                    return;
                } catch (Exception ignored) {
                    // جرّب البديل التالي
                }
            }
            try {
                Intent intent = new Intent(android.provider.Settings.ACTION_SECURITY_SETTINGS);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                activity.startActivity(intent);
                JSObject ret = new JSObject();
                ret.put("opened", true);
                ret.put("via", "security-settings");
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Play Protect unavailable: " + e.getMessage());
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

    /* Task 4: reader ergonomics (keep-on alias, volume nav, brightness,
       immersive, display metrics). Window ops on UI thread only. */
    @PluginMethod public void setKeepScreenOn(PluginCall call) {
        keepScreenOnDesired = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        setKeepAwake(call);
    }
    @PluginMethod public void setVolumeKeyNavigation(PluginCall call) {
        volumeNavActive = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        JSObject r = new JSObject(); r.put("enabled", volumeNavActive); call.resolve(r);
    }
    @PluginMethod public void setReaderBrightness(PluginCall call) {
        brightnessMode = "custom".equals(call.getString("mode", "system")) ? "custom" : "system";
        Double v = call.getDouble("value", 0.7);
        brightnessValue = (float) Math.max(0.02, Math.min(1.0, v == null ? 0.7 : v));
        Activity a = getActivity(); if (a == null) { call.reject("Activity unavailable"); return; }
        a.runOnUiThread(() -> { applyBrightness(a);
            JSObject r = new JSObject(); r.put("mode", brightnessMode); r.put("value", brightnessValue); call.resolve(r); });
    }
    @PluginMethod public void getReaderBrightness(PluginCall call) {
        JSObject r = new JSObject(); r.put("mode", brightnessMode); r.put("value", brightnessValue); call.resolve(r);
    }
    private void applyBrightness(Activity a) {
        WindowManager.LayoutParams lp = a.getWindow().getAttributes();
        lp.screenBrightness = "custom".equals(brightnessMode) ? brightnessValue
            : WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
        a.getWindow().setAttributes(lp);
    }
    @PluginMethod public void setImmersiveMode(PluginCall call) {
        immersiveDesired = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        Activity a = getActivity(); if (a == null) { call.reject("Activity unavailable"); return; }
        a.runOnUiThread(() -> { applyImmersive(a, immersiveDesired && !a.isInMultiWindowMode());
            JSObject r = new JSObject(); r.put("enabled", immersiveDesired); call.resolve(r); });
    }
    private void applyImmersive(Activity a, boolean on) {
        WindowInsetsControllerCompat c = new WindowInsetsControllerCompat(a.getWindow(), a.getWindow().getDecorView());
        if (on) {
            c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            c.hide(WindowInsetsCompat.Type.systemBars());
        } else {
            c.show(WindowInsetsCompat.Type.systemBars());
            boolean dark = (a.getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
            c.setAppearanceLightStatusBars(!dark);
            c.setAppearanceLightNavigationBars(!dark);
        }
    }
    @PluginMethod public void getDisplayMetrics(PluginCall call) {
        Activity a = getActivity(); JSObject r = new JSObject();
        float density = getContext().getResources().getDisplayMetrics().density;
        r.put("isInMultiWindow", a != null && a.isInMultiWindowMode());
        r.put("widthDp", Math.round(getContext().getResources().getDisplayMetrics().widthPixels / density));
        r.put("heightDp", Math.round(getContext().getResources().getDisplayMetrics().heightPixels / density));
        r.put("orientation", getContext().getResources().getConfiguration().orientation
            == Configuration.ORIENTATION_LANDSCAPE ? "landscape" : "portrait");
        call.resolve(r);
    }
    @PluginMethod public void getReaderErgonomicsStatus(PluginCall call) {
        Activity a = getActivity(); JSObject r = new JSObject();
        r.put("keepScreenOn", a != null && (a.getWindow().getAttributes().flags
            & WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) != 0);
        r.put("volumeNavActive", volumeNavActive);
        r.put("brightnessMode", brightnessMode); r.put("brightnessValue", brightnessValue);
        r.put("immersiveActive", immersiveDesired);
        r.put("isInMultiWindow", a != null && a.isInMultiWindowMode());
        call.resolve(r);
    }
    private void releaseErgonomicsOnPause() {
        Activity a = getActivity(); if (a == null) return;
        a.runOnUiThread(() -> {
            a.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            WindowManager.LayoutParams lp = a.getWindow().getAttributes();
            lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
            a.getWindow().setAttributes(lp);
            applyImmersive(a, false);
        });
    }
    private void applyErgonomicsOnResume() {
        Activity a = getActivity(); if (a == null) return;
        a.runOnUiThread(() -> {
            if (keepScreenOnDesired) a.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            applyBrightness(a);
            if (immersiveDesired && !a.isInMultiWindowMode()) applyImmersive(a, true);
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

        String title = call.getString("title", "SAAD محمية");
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

    /* Task 11: biometric lock + recents privacy (native veil, no clash
       with Task 3 shield; podcast/Auto/widgets keep running while locked). */
    private JSObject securityStatus() {
        Activity a = getActivity();
        JSObject r = new JSObject();
        r.put("hardwareStatus", SaadBiometricLockManager.hardwareStatus(getContext()));
        r.put("biometricLockEnabled", SaadBiometricLockManager.lockEnabled(getContext()));
        r.put("recentsPrivacyEnabled", SaadBiometricLockManager.recentsPrivacy(getContext()));
        r.put("relockTimeoutSec", SaadBiometricLockManager.relockTimeoutSec(getContext()));
        r.put("isCurrentlyLocked", SaadBiometricLockManager.isCurrentlyLocked());
        r.put("sdkInt", Build.VERSION.SDK_INT);
        r.put("supportsNativeRecentsApi", Build.VERSION.SDK_INT >= 33);
        r.put("cloudBookShieldActive", SaadWindowSecurityController.isCloudBookShieldActive());
        r.put("flagSecureApplied", SaadWindowSecurityController.flagSecureApplied(a));
        return r;
    }
    @PluginMethod public void securityGetStatus(PluginCall call) { call.resolve(securityStatus()); }
    @PluginMethod public void securitySetBiometricLock(PluginCall call) {
        Activity a = getActivity();
        if (a == null) { call.reject("Activity unavailable"); return; }
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        SaadBiometricLockManager.setBiometricLock(a, enabled, (ok, reason) -> {
            JSObject r = securityStatus();
            r.put("success", ok); r.put("reason", reason == null ? "" : reason);
            call.resolve(r);
        });
    }
    @PluginMethod public void securitySetRecentsPrivacy(PluginCall call) {
        Activity a = getActivity();
        if (a == null) { call.reject("Activity unavailable"); return; }
        SaadBiometricLockManager.setRecentsPrivacy(a,
            Boolean.TRUE.equals(call.getBoolean("enabled", false)));
        call.resolve(securityStatus());
    }
    @PluginMethod public void securitySetRelockTimeout(PluginCall call) {
        Activity a = getActivity();
        if (a == null) { call.reject("Activity unavailable"); return; }
        Integer sec = call.getInt("seconds", 60);
        SaadBiometricLockManager.setRelockTimeout(a, sec == null ? 60 : sec);
        call.resolve(securityStatus());
    }
    @PluginMethod public void securityLockNow(PluginCall call) {
        Activity a = getActivity();
        if (a != null) SaadBiometricLockManager.lockNow(a);
        call.resolve(securityStatus());
    }
    @PluginMethod public void securityOpenDeviceEnrollmentSettings(PluginCall call) {
        Activity a = getActivity();
        JSObject r = new JSObject();
        r.put("opened", a != null && SaadBiometricLockManager.openEnrollmentSettings(a));
        call.resolve(r);
    }

    /* Task 12: Quick Settings tile + ACTION_PROCESS_TEXT. Tile opens go
       through the Task 6 deep-link queue, so the Task 11 lock veil holds
       the request and opens it right after unlock. */
    @PluginMethod public void quickTileGetStatus(PluginCall call) {
        JSObject r = new JSObject();
        r.put("supported", Build.VERSION.SDK_INT >= 24);
        r.put("canRequestOneTapAdd", Build.VERSION.SDK_INT >= 33);
        r.put("mode", SaadQuickSettingsTileService.mode(getContext()));
        call.resolve(r);
    }
    @PluginMethod public void quickTileSetMode(PluginCall call) {
        SaadQuickSettingsTileService.setMode(getContext(), call.getString("mode", "smart"));
        quickTileGetStatus(call);
    }
    @PluginMethod public void quickTileRefresh(PluginCall call) {
        SaadQuickSettingsTileService.refresh(getContext());
        quickTileGetStatus(call);
    }
    @PluginMethod public void quickTileRequestAdd(PluginCall call) {
        JSObject r = new JSObject();
        if (Build.VERSION.SDK_INT < 33) {
            r.put("result", "unsupported_sdk"); call.resolve(r); return;
        }
        try {
            SaadBiometricLockManager.suppressNextRelock();
            StatusBarManager sbm = (StatusBarManager)
                getContext().getSystemService(Context.STATUS_BAR_SERVICE);
            ComponentName cn = new ComponentName(getContext(),
                SaadQuickSettingsTileService.class);
            CharSequence label = getContext().getString(R.string.saad_qs_tile_label);
            Icon icon = Icon.createWithResource(getContext(), R.drawable.ic_qs_saad_tile);
            sbm.requestAddTileService(cn, label, icon,
                ContextCompat.getMainExecutor(getContext()), code -> {
                    JSObject out = new JSObject();
                    out.put("result", code == StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED
                        ? "added"
                        : code == StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED
                        ? "already_added" : "denied");
                    call.resolve(out);
                });
        } catch (Exception e) {
            r.put("result", "denied"); call.resolve(r);
        }
    }
    private ComponentName processTextComponent() {
        return new ComponentName(getContext().getPackageName(),
            getContext().getPackageName() + ".ProcessTextAlias");
    }
    @PluginMethod public void processTextGetEnabled(PluginCall call) {
        JSObject r = new JSObject();
        boolean enabled = true;
        try {
            int state = getContext().getPackageManager()
                .getComponentEnabledSetting(processTextComponent());
            enabled = state != PackageManager.COMPONENT_ENABLED_STATE_DISABLED
                && state != PackageManager.COMPONENT_ENABLED_STATE_DISABLED_USER
                && state != PackageManager.COMPONENT_ENABLED_STATE_DISABLED_UNTIL_USED;
        } catch (Exception ignored) {}
        r.put("enabled", enabled);
        call.resolve(r);
    }
    @PluginMethod public void processTextSetEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        try {
            getContext().getPackageManager().setComponentEnabledSetting(
                processTextComponent(),
                enabled ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                        : PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                PackageManager.DONT_KILL_APP);
        } catch (Exception ignored) {}
        processTextGetEnabled(call);
    }
    @PluginMethod public void consumePendingProcessText(PluginCall call) {
        JSObject payload = pendingProcessText;
        pendingProcessText = null;
        if (payload == null) {
            JSObject r = new JSObject(); r.put("hasText", false); call.resolve(r);
        } else call.resolve(payload);
    }
    /* Isolated ACTION_PROCESS_TEXT path: never touches Task 5 files or
       Task 6 links. Read-only, sanitised, capped at 2000 chars. */
    private static void handleProcessText(Activity activity, Intent intent,
            boolean isColdStart) {
        try {
            CharSequence raw = intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT);
            if (raw == null) return;
            String text = raw.toString()
                .replaceAll("[\\\\u0000-\\\\u0008\\\\u000B\\\\u000C\\\\u000E-\\\\u001F\\\\u007F]", "")
                .trim();
            if (text.isEmpty()) return;
            boolean truncated = text.length() > 2000;
            if (truncated) text = text.substring(0, 2000).trim();
            String source = "";
            try {
                Uri ref = activity.getReferrer();
                if (ref != null && ref.getHost() != null) source = ref.getHost();
            } catch (Exception ignored) {}
            JSObject payload = new JSObject();
            payload.put("hasText", true);
            payload.put("text", text);
            payload.put("wasTruncated", truncated);
            payload.put("sourcePackage", source);
            payload.put("timestamp", System.currentTimeMillis());
            SaadNativePlugin inst = activeInstance;
            if (isColdStart || inst == null
                    || SaadBiometricLockManager.isCurrentlyLocked()) {
                pendingProcessText = payload;
            } else {
                JSObject d = new JSObject();
                d.put("type", "processTextReceived");
                d.put("hasText", true);
                d.put("text", text);
                d.put("wasTruncated", truncated);
                d.put("sourcePackage", source);
                d.put("timestamp", payload.optLong("timestamp", 0));
                inst.notifyListeners("nativeEvent", d);
            }
        } catch (Exception ignored) {}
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
            intent.putExtra(SaadMediaService.EXTRA_TITLE, call.getString("title", "بودكاست SAAD"));
            intent.putExtra(SaadMediaService.EXTRA_ARTIST, call.getString("artist", "SAAD"));
            intent.putExtra(SaadMediaService.EXTRA_ALBUM, call.getString("album", "بودكاست SAAD"));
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
    public void consumePendingFile(PluginCall call) { consumePending(call); }
    @PluginMethod
    public void consumePendingIncomingFile(PluginCall call) { consumePending(call); }
    private void consumePending(PluginCall call) {
        JSObject payload = pendingFilePayload;
        pendingFilePayload = null;
        if (payload != null) call.resolve(payload);
        else { JSObject e = new JSObject(); e.put("hasFile", false); call.resolve(e); }
    }
    private static File localBooksDir(Context ctx) {
        File d = new File(ctx.getFilesDir(), "local_books");
        if (!d.exists()) d.mkdirs();
        return d;
    }
    @PluginMethod
    public void deleteLocalImportedFile(PluginCall call) {
        try {
            String name = call.getString("sha256OrFileName", "");
            File dir = localBooksDir(getContext());
            File target = new File(dir, new File(name).getName());
            String dirPath = dir.getCanonicalPath();
            if (!target.getCanonicalPath().startsWith(dirPath + File.separator)) { call.reject("path outside local_books"); return; }
            JSObject r = new JSObject(); r.put("deleted", target.exists() && target.delete()); call.resolve(r);
        } catch (Exception e) { call.reject("delete failed"); }
    }
    @PluginMethod
    public void getFileGatewaysStatus(PluginCall call) {
        JSObject r = new JSObject();
        File[] files = localBooksDir(getContext()).listFiles();
        int count = 0;
        if (files != null) for (File f : files) if (f.isFile() && !f.getName().startsWith(".tmp")) count++;
        r.put("fileGatewaysReady", true);
        r.put("fileProviderConfigured", true);
        r.put("localBooksCount", count);
        call.resolve(r);
    }
    @PluginMethod
    public void shareNative(PluginCall call) {
        Activity act = getActivity();
        if (act == null) { call.reject("no activity"); return; }
        String title = call.getString("title", "SAAD");
        String text = call.getString("text", "");
        String url = call.getString("url", "");
        String localFileName = call.getString("localFileName", "");
        String displayFileName = call.getString("displayFileName", "");
        new Thread(() -> {
            try {
                Intent send = new Intent(Intent.ACTION_SEND);
                String body = (text + (url.isEmpty() ? "" : "\\n" + url)).trim();
                if (localFileName != null && !localFileName.isEmpty()) {
                    File dir = localBooksDir(act);
                    File f = new File(dir, new File(localFileName).getName());
                    if (!f.getCanonicalPath().startsWith(dir.getCanonicalPath() + File.separator) || !f.exists()) {
                        call.reject("local file not found"); return;
                    }
                    /* Edited metadata name wins: share a copy named after the
                       edited title (share_cache) so WhatsApp etc. receive
                       the new name, not the original random file name. */
                    String wanted = displayFileName == null ? "" : new File(displayFileName).getName()
                        .replaceAll("[\\\\\\\\/:*?\\"<>|\\\\p{Cntrl}]", " ").trim();
                    if (!wanted.isEmpty() && !wanted.equals(f.getName())) {
                        File shareDir = new File(act.getCacheDir(), "share");
                        if (!shareDir.exists()) shareDir.mkdirs();
                        File[] old = shareDir.listFiles();
                        if (old != null) for (File o : old) if (o.isFile()) o.delete();
                        File copy = new File(shareDir, wanted);
                        try (FileInputStream in = new FileInputStream(f);
                             FileOutputStream out = new FileOutputStream(copy)) {
                            byte[] buf = new byte[65536]; int n;
                            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                        }
                        f = copy;
                    }
                    Uri uri = FileProvider.getUriForFile(act, act.getPackageName() + ".fileprovider", f);
                    String mime = call.getString("mimeType", "");
                    send.setType(mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    send.setClipData(ClipData.newRawUri(title, uri));
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } else {
                    send.setType("text/plain");
                }
                send.putExtra(Intent.EXTRA_SUBJECT, title);
                send.putExtra(Intent.EXTRA_TITLE, title);
                if (!body.isEmpty()) send.putExtra(Intent.EXTRA_TEXT, body);
                Intent chooser = Intent.createChooser(send, title);
                chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                SaadBiometricLockManager.suppressNextRelock();
                act.startActivity(chooser);
                JSObject r = new JSObject(); r.put("shared", true); call.resolve(r);
            } catch (Exception e) { call.reject("share failed"); }
        }).start();
    }



    /* Ext-03: Google Drive (drive.file only) + SAF import.
       SAF lets the user browse their own Drive with zero restricted
       scopes; backup auth asks only for drive.file, incrementally,
       when the user taps connect. Every GMS call is guarded so Huawei
       (no GMS) keeps local import + local JSON backup fully working. */
    private boolean gmsAvailable() {
        try {
            return GoogleApiAvailability.getInstance()
                .isGooglePlayServicesAvailable(getContext()) == ConnectionResult.SUCCESS;
        } catch (Throwable t) { return false; }
    }
    @PluginMethod
    public void driveGetAvailability(PluginCall call) {
        JSObject r = new JSObject();
        boolean gms = gmsAvailable();
        android.content.SharedPreferences p =
            getContext().getSharedPreferences("saad_drive_backup", Context.MODE_PRIVATE);
        r.put("gmsAvailable", gms);
        r.put("connected", gms && p.getBoolean("connected", false));
        r.put("accountHint", p.getString("accountHint", ""));
        String last = p.getString("lastBackupAt", "");
        if (last == null || last.isEmpty()) r.put("lastBackupAt", org.json.JSONObject.NULL);
        else r.put("lastBackupAt", last);
        long size = p.getLong("lastBackupSizeBytes", 0);
        if (size > 0) r.put("lastBackupSizeBytes", size);
        else r.put("lastBackupSizeBytes", org.json.JSONObject.NULL);
        r.put("driveScopeUsed", "drive.file");
        call.resolve(r);
    }
    @PluginMethod
    public void driveRequestAuthorization(PluginCall call) {
        Activity act = getActivity();
        boolean interactive = Boolean.TRUE.equals(call.getBoolean("interactive", true));
        if (act == null || !gmsAvailable()) {
            JSObject r = new JSObject();
            r.put("authorized", false); r.put("code", "no_gms");
            call.resolve(r); return;
        }
        try {
            AuthorizationRequest request = AuthorizationRequest.builder()
                .setRequestedScopes(java.util.Collections.singletonList(
                    new Scope("https://www.googleapis.com/auth/drive.file")))
                .build();
            AuthorizationClient client = Identity.getAuthorizationClient(act);
            client.authorize(request)
                .addOnSuccessListener(result -> {
                    try {
                        if (result.hasResolution()) {
                            if (!interactive) {
                                JSObject r = new JSObject();
                                r.put("authorized", false);
                                r.put("needsInteractiveConsent", true);
                                call.resolve(r); return;
                            }
                            PendingIntent pending = result.getPendingIntent();
                            if (pending == null) { call.reject("drive auth resolution missing"); return; }
                            pendingDriveAuthCall = call;
                            SaadBiometricLockManager.suppressNextRelock();
                            act.startIntentSenderForResult(pending.getIntentSender(),
                                DRIVE_AUTH_REQUEST_CODE, null, 0, 0, 0);
                        } else {
                            resolveDriveAuth(call, act, result);
                        }
                    } catch (Throwable t) { call.reject("drive auth failed"); }
                })
                .addOnFailureListener(e -> {
                    JSObject r = new JSObject();
                    r.put("authorized", false); r.put("code", "auth_failed");
                    call.resolve(r);
                });
        } catch (Throwable t) {
            JSObject r = new JSObject();
            r.put("authorized", false); r.put("code", "no_gms");
            call.resolve(r);
        }
    }
    private void resolveDriveAuth(PluginCall call, Activity act, AuthorizationResult result) {
        String token = result == null ? null : result.getAccessToken();
        JSObject r = new JSObject();
        if (token == null || token.isEmpty()) {
            r.put("authorized", false); r.put("needsInteractiveConsent", true);
            call.resolve(r); return;
        }
        String hint = "";
        try {
            if (result.toGoogleSignInAccount() != null)
                hint = String.valueOf(result.toGoogleSignInAccount().getEmail());
        } catch (Throwable ignored) {}
        act.getSharedPreferences("saad_drive_backup", Context.MODE_PRIVATE).edit()
            .putBoolean("connected", true).putString("accountHint", hint).apply();
        r.put("authorized", true);
        r.put("accessToken", token); // memory-only on the JS side, never stored
        r.put("accountHint", hint);
        call.resolve(r);
    }
    public static void handleDriveAuthResult(Activity activity, int resultCode, Intent data) {
        PluginCall call = pendingDriveAuthCall;
        pendingDriveAuthCall = null;
        if (call == null) return;
        SaadNativePlugin inst = activeInstance;
        try {
            if (resultCode != Activity.RESULT_OK || data == null) {
                JSObject r = new JSObject();
                r.put("authorized", false); r.put("needsInteractiveConsent", true);
                call.resolve(r); return;
            }
            AuthorizationResult result =
                Identity.getAuthorizationClient(activity).getAuthorizationResultFromIntent(data);
            if (inst != null) inst.resolveDriveAuth(call, activity, result);
            else call.reject("drive auth failed");
        } catch (Throwable t) {
            JSObject r = new JSObject();
            r.put("authorized", false); r.put("code", "auth_failed");
            call.resolve(r);
        }
    }
    @PluginMethod
    public void driveDisconnect(PluginCall call) {
        try {
            getContext().getSharedPreferences("saad_drive_backup", Context.MODE_PRIVATE)
                .edit().putBoolean("connected", false).putString("accountHint", "").apply();
        } catch (Throwable ignored) {}
        JSObject r = new JSObject(); r.put("disconnected", true); call.resolve(r);
    }
    @PluginMethod
    public void pickBooksFromDriveOrDevice(PluginCall call) {
        Activity act = getActivity();
        if (act == null) { call.reject("no activity"); return; }
        boolean multiple = !Boolean.FALSE.equals(call.getBoolean("allowMultiple", true));
        act.runOnUiThread(() -> {
            try {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES,
                    new String[]{"application/pdf", "application/epub+zip"});
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
                SaadBiometricLockManager.suppressNextRelock();
                startActivityForResult(call, intent, "pickBooksResult");
            } catch (Throwable t) { call.reject("picker unavailable"); }
        });
    }
    @ActivityCallback
    private void pickBooksResult(PluginCall call, ActivityResult result) {
        JSArray imported = new JSArray();
        JSArray duplicates = new JSArray();
        JSArray rejected = new JSArray();
        Intent data = result == null ? null : result.getData();
        if (result == null || result.getResultCode() != Activity.RESULT_OK || data == null) {
            JSObject r = new JSObject();
            r.put("cancelled", true);
            r.put("imported", imported); r.put("duplicates", duplicates); r.put("rejected", rejected);
            call.resolve(r); return;
        }
        java.util.List<Uri> uris = new java.util.ArrayList<>();
        if (data.getClipData() != null) {
            for (int i = 0; i < data.getClipData().getItemCount() && uris.size() < 10; i++) {
                Uri u = data.getClipData().getItemAt(i).getUri();
                if (u != null) uris.add(u);
            }
        } else if (data.getData() != null) {
            uris.add(data.getData());
        }
        Activity act = getActivity();
        new Thread(() -> {
            for (Uri uri : uris) {
                JSObject payload = readIncomingUri(act, uri, null);
                if (payload == null || payload.has("errorCode")) {
                    rejected.put(payload == null ? errorPayload("corrupt") : payload);
                } else if (payload.optBoolean("alreadyImported", false)) {
                    duplicates.put(payload);
                } else {
                    imported.put(payload);
                }
            }
            JSObject r = new JSObject();
            r.put("cancelled", false);
            r.put("imported", imported); r.put("duplicates", duplicates); r.put("rejected", rejected);
            call.resolve(r);
        }).start();
    }
    @PluginMethod
    public void shareTextFile(PluginCall call) {
        Activity act = getActivity();
        if (act == null) { call.reject("no activity"); return; }
        String content = call.getString("content", "");
        if (content == null || content.length() > 6 * 1024 * 1024) {
            call.reject("file too large"); return;
        }
        String rawName = call.getString("fileName", "saad-backup.json");
        String sanitizedName = new File(rawName == null ? "saad-backup.json" : rawName).getName()
            .replaceAll("[^A-Za-z0-9._-]", "_");
        final String fileName = sanitizedName.isEmpty() ? "saad-backup.json" : sanitizedName;
        String mime = call.getString("mimeType", "application/json");
        act.runOnUiThread(() -> {
            try {
                File dir = new File(act.getCacheDir(), "share");
                if (!dir.exists()) dir.mkdirs();
                File f = new File(dir, fileName);
                try (FileOutputStream out = new FileOutputStream(f)) {
                    out.write(content.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                }
                Uri uri = FileProvider.getUriForFile(act, act.getPackageName() + ".fileprovider", f);
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType(mime == null || mime.isEmpty() ? "application/json" : mime);
                send.putExtra(Intent.EXTRA_STREAM, uri);
                send.putExtra(Intent.EXTRA_SUBJECT, fileName);
                send.setClipData(ClipData.newRawUri(fileName, uri));
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                Intent chooser = Intent.createChooser(send, fileName);
                chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                SaadBiometricLockManager.suppressNextRelock();
                act.startActivity(chooser);
                JSObject r = new JSObject(); r.put("shared", true); call.resolve(r);
            } catch (Throwable t) { call.reject("share failed"); }
        });
    }

    /* Task 6: App Links pending queue + dynamic icon shortcuts.
       File intents (Task 5) are handled first and never reach here. */
    @PluginMethod
    public void consumePendingDeepLink(PluginCall call) {
        JSObject payload = pendingDeepLink;
        pendingDeepLink = null;
        if (payload != null) call.resolve(payload);
        else { JSObject e = new JSObject(); e.put("hasLink", false); call.resolve(e); }
    }
    @PluginMethod
    public void setDynamicShortcuts(PluginCall call) {
        try {
            Context ctx = getContext();
            org.json.JSONArray arr = call.getArray("shortcuts");
            java.util.List<ShortcutInfoCompat> list = new java.util.ArrayList<>();
            dynamicShortcutState.clear();
            int count = arr == null ? 0 : Math.min(arr.length(), 2);
            for (int i = 0; i < count; i++) {
                org.json.JSONObject o = arr.getJSONObject(i);
                String id = o.optString("id", "dynamic_" + i);
                String uri = o.optString("uri", "");
                if (uri.isEmpty() || !uri.startsWith("saad://")) continue;
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(uri));
                intent.setPackage(ctx.getPackageName());
                intent.putExtra("saad_shortcut_uri", uri);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                int iconRes = ctx.getResources().getIdentifier(
                    o.optString("icon", "ic_shortcut_continue_book"), "drawable", ctx.getPackageName());
                ShortcutInfoCompat.Builder b = new ShortcutInfoCompat.Builder(ctx, id)
                    .setShortLabel(o.optString("shortLabel", "SAAD"))
                    .setLongLabel(o.optString("longLabel", o.optString("shortLabel", "SAAD")))
                    .setRank(o.optInt("rank", i))
                    .setIntent(intent);
                if (iconRes != 0) b.setIcon(IconCompat.createWithResource(ctx, iconRes));
                list.add(b.build());
                JSObject st = new JSObject();
                st.put("id", id); st.put("shortLabel", o.optString("shortLabel", ""));
                st.put("longLabel", o.optString("longLabel", "")); st.put("uri", uri);
                dynamicShortcutState.add(st);
            }
            boolean ok = ShortcutManagerCompat.setDynamicShortcuts(ctx, list);
            JSObject r = new JSObject(); r.put("ok", ok); r.put("count", list.size());
            call.resolve(r);
        } catch (Exception e) { call.reject("shortcuts failed"); }
    }
    @PluginMethod
    public void clearDynamicShortcuts(PluginCall call) {
        try { ShortcutManagerCompat.removeAllDynamicShortcuts(getContext()); } catch (Exception ignored) {}
        dynamicShortcutState.clear();
        JSObject r = new JSObject(); r.put("ok", true); call.resolve(r);
    }
    @PluginMethod
    public void getShortcutsDiagnostics(PluginCall call) {
        JSObject r = new JSObject();
        r.put("activeDynamicShortcutsCount", dynamicShortcutState.size());
        JSArray ids = new JSArray();
        synchronized (dynamicShortcutState) {
            for (JSObject st : dynamicShortcutState) ids.put(st);
        }
        r.put("dynamicShortcuts", ids);
        r.put("lastDeepLink", lastDeepLinkUrl);
        r.put("hasPendingDeepLink", pendingDeepLink != null);
        call.resolve(r);
    }

    /* Task 7: native podcast engine control (Media3). One engine only on
       Android; the web <audio> element is disabled by the web module. */
    private MediaController podcastController;
    private ListenableFuture<MediaController> podcastControllerFuture;
    private final Handler podcastTickHandler = new Handler(Looper.getMainLooper());
    private boolean appForeground = true;
    private String podcastError = "";
    private final Runnable podcastTick = new Runnable() {
        @Override public void run() {
            if (podcastController != null && podcastController.isPlaying() && appForeground) {
                JSObject d = new JSObject();
                d.put("type", "podcastProgressTick");
                d.put("state", podcastStateObject());
                notifyListeners("nativeEvent", d);
                podcastTickHandler.postDelayed(this, 1000L);
            }
        }
    };
    private JSObject podcastStateObject() {
        JSObject r = new JSObject();
        MediaController c = podcastController;
        r.put("isReady", c != null);
        r.put("isPlaying", c != null && c.isPlaying());
        int st = c != null ? c.getPlaybackState() : Player.STATE_IDLE;
        r.put("playbackState", st == Player.STATE_BUFFERING ? "buffering"
            : st == Player.STATE_READY ? "ready"
            : st == Player.STATE_ENDED ? "ended" : "idle");
        MediaItem item = c != null ? c.getCurrentMediaItem() : null;
        r.put("episodeId", item != null ? item.mediaId : "");
        r.put("title", item != null && item.mediaMetadata.title != null ? String.valueOf(item.mediaMetadata.title) : "");
        r.put("showTitle", item != null && item.mediaMetadata.artist != null ? String.valueOf(item.mediaMetadata.artist) : "");
        r.put("positionMs", c != null ? Math.max(0L, c.getCurrentPosition()) : 0L);
        long dur = c != null ? c.getDuration() : 0L;
        r.put("durationMs", dur > 0 ? dur : 0L);
        r.put("bufferedPositionMs", c != null ? Math.max(0L, c.getBufferedPosition()) : 0L);
        r.put("speed", c != null ? c.getPlaybackParameters().speed : 1.0);
        r.put("sleepTimerRemainingMs", SaadMediaSessionService.sleepRemainingMs());
        r.put("sleepAtEndOfEpisode", SaadMediaSessionService.sleepAtEndOfEpisode());
        r.put("error", podcastError);
        r.put("castAvailable", SaadCast.available(getContext()));
        r.put("castConnected", SaadCast.connected(getContext()));
        r.put("castDeviceName", SaadCast.connectedDeviceName(getContext()));
        if (SaadCast.connected(getContext())) {
            r.put("isPlaying", SaadCast.isPlaying(getContext()));
            r.put("positionMs", SaadCast.positionMs(getContext()));
            long castDur = SaadCast.durationMs(getContext());
            if (castDur > 0) r.put("durationMs", castDur);
        }
        return r;
    }
    // Capacitor JS numbers arrive as Integer/Double, never Long, so
    // PluginCall.getLong() always returns its default (0) — that made every
    // podcast seek/start position 0 and restarted episodes from the beginning
    // (streaming and offline alike). Read numbers through getDouble instead.
    private static long callLong(PluginCall call, String name, long def) {
        Double v = call.getDouble(name, null);
        if (v != null && !v.isNaN() && !v.isInfinite()) return Math.round(v);
        Long l = call.getLong(name, null);
        return l != null ? l : def;
    }
    private void emitPodcastState() {
        JSObject d = new JSObject();
        d.put("type", "podcastStateChanged");
        d.put("state", podcastStateObject());
        notifyListeners("nativeEvent", d);
        podcastTickHandler.removeCallbacks(podcastTick);
        if (podcastController != null && podcastController.isPlaying() && appForeground) {
            podcastTickHandler.postDelayed(podcastTick, 1000L);
        }
    }
    private interface PodcastAction { void run(MediaController c); }
    private void withPodcastController(PluginCall call, PodcastAction action) {
        Activity act = getActivity();
        Runnable task = () -> {
            if (podcastController != null) {
                try { action.run(podcastController); call.resolve(podcastStateObject()); }
                catch (Exception e) { call.reject("podcast failed: " + e.getMessage()); }
                return;
            }
            if (podcastControllerFuture == null) {
                SessionToken token = new SessionToken(getContext(),
                    new ComponentName(getContext(), SaadMediaSessionService.class));
                podcastControllerFuture = new MediaController.Builder(getContext(), token)
                    .setApplicationLooper(Looper.getMainLooper()).buildAsync();
            }
            podcastControllerFuture.addListener(() -> {
                try {
                    podcastController = podcastControllerFuture.get();
                    podcastController.addListener(new Player.Listener() {
                        @Override public void onEvents(Player player, Player.Events events) { emitPodcastState(); }
                        @Override public void onPlayerError(PlaybackException error) {
                            podcastError = error != null ? String.valueOf(error.getMessage()) : "audio error";
                            emitPodcastState();
                        }
                    });
                    action.run(podcastController);
                    call.resolve(podcastStateObject());
                } catch (Exception e) {
                    podcastControllerFuture = null;
                    podcastController = null;
                    call.reject("podcast controller failed: " + e.getMessage());
                }
            }, MoreExecutors.directExecutor());
        };
        if (act != null) act.runOnUiThread(task); else task.run();
    }
    @PluginMethod
    public void podcastLoadAndPlay(PluginCall call) {
        podcastError = "";
        if (Build.VERSION.SDK_INT >= 33 && getContext().checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            Activity act = getActivity();
            if (act != null) ActivityCompat.requestPermissions(act, new String[]{Manifest.permission.POST_NOTIFICATIONS}, 7107);
        }
        String id = call.getString("id", "");
        String url = call.getString("audioUrl", "");
        try {
            org.json.JSONObject ep = new org.json.JSONObject();
            ep.put("id", id); ep.put("title", call.getString("title", ""));
            ep.put("showTitle", call.getString("showTitle", ""));
            ep.put("author", call.getString("author", ""));
            ep.put("audioUrl", url); ep.put("coverUrl", call.getString("coverUrl", ""));
            ep.put("positionMs", callLong(call, "startPositionMs", 0L));
            lastEpisodeJson = ep.toString();
            if (!url.startsWith("file:")) SaadMediaSessionService.mergeAutoEpisode(getContext(), ep);
        } catch (Exception ignored) {}
        if (SaadCast.connected(getContext())
                && SaadCast.load(getContext(), call.getString("title", ""), call.getString("showTitle", ""),
                    url, call.getString("coverUrl", ""), callLong(call, "startPositionMs", 0L),
                    Boolean.TRUE.equals(call.getBoolean("autoPlay", true)))) {
            if (podcastController != null) podcastController.pause();
            call.resolve(podcastStateObject());
            return;
        }
        long startMs = callLong(call, "startPositionMs", 0L);
        boolean autoPlay = Boolean.TRUE.equals(call.getBoolean("autoPlay", true));
        Double speedObj = call.getDouble("playbackSpeed", 1.0);
        double speed = speedObj == null ? 1.0 : speedObj;
        final String titleStr = call.getString("title", "") == null ? "" : call.getString("title", "");
        final String showStr = call.getString("showTitle", "") == null ? "" : call.getString("showTitle", "");
        final String authorStr = call.getString("author", "") == null ? "" : call.getString("author", "");
        final String coverStr = call.getString("coverUrl", "") == null ? "" : call.getString("coverUrl", "");
        withPodcastController(call, c -> {
            MediaItem current = c.getCurrentMediaItem();
            boolean same = current != null && id.equals(current.mediaId)
                && c.getPlaybackState() != Player.STATE_ENDED && c.getPlaybackState() != Player.STATE_IDLE;
            if (!same) {
                MediaMetadata meta = new MediaMetadata.Builder()
                    .setTitle(titleStr)
                    .setArtist(showStr)
                    .setAlbumTitle(authorStr)
                    .setArtworkUri(coverStr.isEmpty() ? null : Uri.parse(coverStr))
                    .build();
                MediaItem item = new MediaItem.Builder().setMediaId(id).setUri(url).setMediaMetadata(meta).build();
                c.setMediaItem(item, Math.max(0L, startMs));
                c.prepare();
            } else if (startMs > 0 && Math.abs(c.getCurrentPosition() - startMs) > 3000L) {
                c.seekTo(startMs);
            }
            c.setPlaybackSpeed((float) Math.max(0.5, Math.min(3.0, speed)));
            c.setPlayWhenReady(autoPlay);
            if (autoPlay) c.play();
            emitPodcastState();
        });
    }
    @PluginMethod public void podcastPlay(PluginCall call) { if (SaadCast.connected(getContext())) { SaadCast.play(getContext()); emitPodcastState(); call.resolve(podcastStateObject()); return; } withPodcastController(call, c -> { c.play(); emitPodcastState(); }); }
    @PluginMethod public void podcastPause(PluginCall call) { if (SaadCast.connected(getContext())) { SaadCast.pause(getContext()); emitPodcastState(); call.resolve(podcastStateObject()); return; } withPodcastController(call, c -> { c.pause(); emitPodcastState(); }); }
    @PluginMethod public void podcastTogglePlay(PluginCall call) { withPodcastController(call, c -> { if (c.isPlaying()) c.pause(); else c.play(); emitPodcastState(); }); }
    @PluginMethod public void podcastStop(PluginCall call) { withPodcastController(call, c -> { c.stop(); c.clearMediaItems(); SaadMediaSessionService.applySleepTimer(0, false); emitPodcastState(); }); }
    @PluginMethod public void podcastSeekTo(PluginCall call) { long ms = callLong(call, "positionMs", 0L); if (SaadCast.connected(getContext())) { SaadCast.seekTo(getContext(), ms); emitPodcastState(); call.resolve(podcastStateObject()); return; } withPodcastController(call, c -> { c.seekTo(Math.max(0L, ms)); emitPodcastState(); }); }
    @PluginMethod public void podcastSkipBy(PluginCall call) { long ms = callLong(call, "deltaMs", 0L); withPodcastController(call, c -> { c.seekTo(Math.max(0L, c.getCurrentPosition() + ms)); emitPodcastState(); }); }
    @PluginMethod public void podcastSetSpeed(PluginCall call) { Double spObj = call.getDouble("speed", 1.0); double sp = spObj == null ? 1.0 : spObj; withPodcastController(call, c -> c.setPlaybackSpeed((float) Math.max(0.5, Math.min(3.0, sp)))); }
    @PluginMethod public void podcastSetSleepTimer(PluginCall call) {
        long mins = callLong(call, "minutes", 0L);
        boolean end = Boolean.TRUE.equals(call.getBoolean("endOfEpisode", false));
        SaadMediaSessionService.applySleepTimer(mins, end);
        JSObject r = podcastStateObject(); call.resolve(r);
    }
    /* Task 8: Android Auto catalog sync + Google Cast (podcast only). */
    private String lastEpisodeJson = "";
    @PluginMethod public void podcastSyncAutoCatalog(PluginCall call) {
        try {
            org.json.JSONArray items = call.getArray("items") == null
                ? new org.json.JSONArray() : new org.json.JSONArray(call.getArray("items").toString());
            SaadMediaSessionService.saveAutoCatalog(getContext(), items.toString());
            JSObject r = new JSObject(); r.put("synced", items.length()); call.resolve(r);
        } catch (Exception e) { call.reject("catalog sync failed: " + e.getMessage()); }
    }
    @PluginMethod public void podcastCastStatus(PluginCall call) {
        JSObject r = new JSObject();
        r.put("available", SaadCast.available(getContext()));
        r.put("connected", SaadCast.connected(getContext()));
        r.put("deviceName", SaadCast.connectedDeviceName(getContext()));
        call.resolve(r);
    }
    @PluginMethod public void podcastCastRoutes(PluginCall call) {
        JSObject r = new JSObject();
        try { r.put("routes", new JSArray(SaadCast.routes(getActivity()).toString())); }
        catch (Exception e) { r.put("routes", new JSArray()); }
        r.put("available", SaadCast.available(getContext()));
        call.resolve(r);
    }
    @PluginMethod public void podcastCastSelectRoute(PluginCall call) {
        SaadCast.setListener(getContext(), (connected, name) -> {
            JSObject d = new JSObject();
            d.put("type", "castStateChanged"); d.put("connected", connected); d.put("deviceName", name);
            notifyListeners("nativeEvent", d);
            if (connected && !lastEpisodeJson.isEmpty()) {
                try {
                    org.json.JSONObject ep = new org.json.JSONObject(lastEpisodeJson);
                    long pos = podcastController != null ? podcastController.getCurrentPosition() : ep.optLong("positionMs", 0);
                    boolean wasPlaying = podcastController != null && podcastController.isPlaying();
                    if (SaadCast.load(getContext(), ep.optString("title"), ep.optString("showTitle"),
                            ep.optString("audioUrl"), ep.optString("coverUrl"), pos, wasPlaying)) {
                        if (podcastController != null) podcastController.pause();
                    }
                } catch (Exception ignored) {}
            } else if (!connected && podcastController != null) {
                long pos = SaadCast.positionMs(getContext());
                if (pos > 0) podcastController.seekTo(pos);
            }
            emitPodcastState();
        });
        boolean ok = SaadCast.selectRoute(getActivity(), call.getString("routeId", ""));
        JSObject r = new JSObject(); r.put("selected", ok); call.resolve(r);
    }
    @PluginMethod public void podcastCastDisconnect(PluginCall call) {
        long pos = SaadCast.positionMs(getContext());
        boolean wasPlaying = SaadCast.isPlaying(getContext());
        SaadCast.disconnect(getContext());
        if (podcastController != null && pos > 0) {
            podcastController.seekTo(pos);
            if (wasPlaying) podcastController.play();
        }
        emitPodcastState();
        call.resolve(podcastStateObject());
    }
    @PluginMethod public void podcastGetState(PluginCall call) {
        if (podcastController == null) { call.resolve(podcastStateObject()); return; }
        withPodcastController(call, c -> {});
    }
    @PluginMethod public void podcastWriteOfflineChunk(PluginCall call) {
        try {
            String safe = call.getString("episodeId", "episode").replaceAll("[^A-Za-z0-9._-]", "_");
            File dir = SaadDownloadStore.podcastDir(getContext());
            File file = new File(dir, safe + ".audio");
            boolean append = Boolean.TRUE.equals(call.getBoolean("append", false));
            byte[] bytes = Base64.decode(call.getString("base64", ""), Base64.DEFAULT);
            try (FileOutputStream out = new FileOutputStream(file, append)) { out.write(bytes); }
            JSObject r = new JSObject();
            r.put("localPath", file.getAbsolutePath());
            r.put("sizeBytes", file.length());
            call.resolve(r);
        } catch (Exception e) { call.reject("offline write failed: " + e.getMessage()); }
    }

    /* Task 9: WorkManager downloads + reminder + storage (no exact alarm). */
    public static void emitDownloadEvent(String type, String id, String status, int percent) {
        SaadNativePlugin inst = activeInstance;
        if (inst == null) return;
        JSObject d = new JSObject();
        d.put("type", type); d.put("id", id); d.put("status", status);
        d.put("progressPercent", percent);
        try { inst.notifyListeners("nativeEvent", d); } catch (Exception ignored) {}
    }
    private void enqueueDownload(org.json.JSONObject item, boolean replace) {
        Data data = new Data.Builder()
            .putString("id", item.optString("id"))
            .putString("type", item.optString("type", "cloud_book"))
            .putString("title", item.optString("title", ""))
            .putString("url", item.optString("url", ""))
            .putString("fileExt", item.optString("fileExt", ""))
            .putString("headers", item.optString("headers", ""))
            .build();
        Constraints constraints = new Constraints.Builder()
            .setRequiredNetworkType(item.optBoolean("wifiOnly", false)
                ? NetworkType.UNMETERED : NetworkType.CONNECTED)
            .build();
        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(SaadDownloadWorker.class)
            .setInputData(data)
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, java.util.concurrent.TimeUnit.SECONDS)
            .addTag("saad_dl_" + item.optString("id"))
            .build();
        WorkManager.getInstance(getContext()).enqueueUniqueWork(
            "saad_dl_" + item.optString("id"),
            replace ? ExistingWorkPolicy.REPLACE : ExistingWorkPolicy.KEEP, req);
    }
    @PluginMethod public void downloadStart(PluginCall call) {
        try {
            SaadNotificationChannels.ensure(getContext());
            String id = SaadDownloadStore.safeId(call.getString("id", ""));
            String type = call.getString("type", "cloud_book");
            if (!"cloud_book".equals(type) && !"podcast_episode".equals(type)) type = "cloud_book";
            String url = call.getString("url", "");
            if (url == null || !url.startsWith("https://")) { call.reject("https url required"); return; }
            org.json.JSONObject item = new org.json.JSONObject();
            item.put("id", id); item.put("type", type);
            item.put("origin", call.getString("origin", ""));
            item.put("title", call.getString("title", ""));
            item.put("showTitle", call.getString("showTitle", ""));
            item.put("url", url);
            item.put("fileExt", SaadDownloadStore.safeExt(call.getString("fileExt", ""), type));
            item.put("coverUrl", call.getString("coverUrl", ""));
            item.put("headers", call.getString("headers", ""));
            item.put("wifiOnly", Boolean.TRUE.equals(call.getBoolean("wifiOnly", false)));
            item.put("status", "queued");
            item.put("totalBytes", 0);
            SaadDownloadStore.upsert(getContext(), item);
            enqueueDownload(item, false);
            JSObject r = new JSObject(); r.put("id", id); r.put("status", "queued");
            call.resolve(r);
        } catch (Exception e) { call.reject("download start failed: " + e.getMessage()); }
    }
    @PluginMethod public void downloadPause(PluginCall call) {
        String id = SaadDownloadStore.safeId(call.getString("id", ""));
        try { WorkManager.getInstance(getContext()).cancelUniqueWork("saad_dl_" + id); }
        catch (Exception ignored) {}
        SaadDownloadStore.patch(getContext(), id, "status", "paused");
        JSObject r = new JSObject(); r.put("id", id); r.put("status", "paused"); call.resolve(r);
    }
    @PluginMethod public void downloadResume(PluginCall call) {
        String id = SaadDownloadStore.safeId(call.getString("id", ""));
        org.json.JSONObject item = SaadDownloadStore.find(getContext(), id);
        if (item == null) { call.reject("download not found"); return; }
        SaadDownloadStore.patch(getContext(), id, "status", "queued");
        enqueueDownload(item, true);
        JSObject r = new JSObject(); r.put("id", id); r.put("status", "queued"); call.resolve(r);
    }
    @PluginMethod public void downloadCancel(PluginCall call) {
        String id = SaadDownloadStore.safeId(call.getString("id", ""));
        try { WorkManager.getInstance(getContext()).cancelUniqueWork("saad_dl_" + id); }
        catch (Exception ignored) {}
        org.json.JSONObject item = SaadDownloadStore.find(getContext(), id);
        if (item != null) {
            File fin = SaadDownloadStore.finalFile(getContext(), id,
                item.optString("type"), item.optString("fileExt"));
            new File(fin.getParentFile(), fin.getName() + ".part").delete();
        }
        SaadDownloadStore.patch(getContext(), id, "status", "cancelled");
        JSObject r = new JSObject(); r.put("id", id); r.put("status", "cancelled"); call.resolve(r);
    }
    @PluginMethod public void downloadDeleteOffline(PluginCall call) {
        String id = SaadDownloadStore.safeId(call.getString("id", ""));
        try { WorkManager.getInstance(getContext()).cancelUniqueWork("saad_dl_" + id); }
        catch (Exception ignored) {}
        org.json.JSONObject item = SaadDownloadStore.find(getContext(), id);
        String type = call.getString("type", item == null ? "cloud_book" : item.optString("type"));
        File fin = SaadDownloadStore.finalFile(getContext(), id, type,
            item == null ? "" : item.optString("fileExt"));
        fin.delete();
        new File(fin.getParentFile(), fin.getName() + ".part").delete();
        if (item != null && "podcast_episode".equals(type))
            SaadDownloadStore.updateAutoCatalogLocalPath(getContext(), item, "");
        SaadDownloadStore.remove(getContext(), id);
        JSObject r = new JSObject(); r.put("id", id); r.put("deleted", true); call.resolve(r);
    }
    @PluginMethod public void downloadGetQueue(PluginCall call) {
        try {
            org.json.JSONArray arr = new org.json.JSONArray();
            for (org.json.JSONObject o : SaadDownloadStore.queue(getContext())) arr.put(o);
            JSObject r = new JSObject();
            r.put("items", new JSArray(arr.toString()));
            call.resolve(r);
        } catch (Exception e) { call.reject("queue failed: " + e.getMessage()); }
    }
    @PluginMethod public void reminderSetConfig(PluginCall call) {
        try {
            SaadNotificationChannels.ensure(getContext());
            android.content.SharedPreferences.Editor e =
                SaadReminderScheduler.prefs(getContext()).edit();
            e.putBoolean("enabled", Boolean.TRUE.equals(call.getBoolean("enabled", false)));
            e.putInt("hour", Math.max(0, Math.min(23, call.getInt("hour", 21))));
            e.putInt("minute", Math.max(0, Math.min(59, call.getInt("minute", 30))));
            Object days = call.getData().opt("daysOfWeek");
            e.putString("daysOfWeek", days == null ? "0,1,2,3,4,5,6"
                : days.toString().replaceAll("[\\\\[\\\\]\\\\s]", ""));
            e.putBoolean("skipIfReadToday",
                !Boolean.FALSE.equals(call.getBoolean("skipIfReadToday", true)));
            String book = call.getString("lastBookTitle", "");
            if (book != null && !book.trim().isEmpty()) e.putString("lastBookTitle", book.trim());
            e.apply();
            SaadReminderScheduler.scheduleNext(getContext());
            call.resolve(new JSObject(SaadReminderScheduler.config(getContext()).toString()));
        } catch (Exception ex) { call.reject("reminder failed: " + ex.getMessage()); }
    }
    @PluginMethod public void reminderGetConfig(PluginCall call) {
        try { call.resolve(new JSObject(SaadReminderScheduler.config(getContext()).toString())); }
        catch (Exception e) { call.reject("reminder failed: " + e.getMessage()); }
    }
    @PluginMethod public void reminderMarkReadToday(PluginCall call) {
        SaadReminderScheduler.markReadToday(getContext(), call.getString("lastBookTitle", ""));
        SaadReminderScheduler.markBookReadToday(getContext(), call.getString("bookId", ""));
        JSObject r = new JSObject(); r.put("marked", true); call.resolve(r);
    }
    @PluginMethod public void bookRemindersSetConfig(PluginCall call) {
        try {
            SaadNotificationChannels.ensure(getContext());
            String json = call.getString("remindersJson", "[]");
            // Validate before storing so a bad payload never wipes chains.
            new org.json.JSONArray(json == null ? "[]" : json);
            SaadReminderScheduler.prefs(getContext()).edit()
                .putString("bookRemindersJson", json == null ? "[]" : json).apply();
            SaadReminderScheduler.scheduleBookReminders(getContext());
            JSObject r = new JSObject();
            r.put("remindersJson", SaadReminderScheduler.prefs(getContext())
                .getString("bookRemindersJson", "[]"));
            call.resolve(r);
        } catch (Exception ex) { call.reject("book reminders failed: " + ex.getMessage()); }
    }
    @PluginMethod public void bookRemindersGetConfig(PluginCall call) {
        try {
            JSObject r = new JSObject();
            r.put("remindersJson", SaadReminderScheduler.prefs(getContext())
                .getString("bookRemindersJson", "[]"));
            call.resolve(r);
        } catch (Exception e) { call.reject("book reminders failed: " + e.getMessage()); }
    }
    @PluginMethod public void notificationsGetPermissionState(PluginCall call) {
        JSObject r = new JSObject();
        boolean granted = Build.VERSION.SDK_INT < 33
            || getContext().checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
        r.put("granted", granted);
        r.put("state", granted ? "granted" : "prompt");
        call.resolve(r);
    }
    @PluginMethod public void notificationsRequestPermission(PluginCall call) {
        SaadNotificationChannels.ensure(getContext());
        if (Build.VERSION.SDK_INT >= 33
                && getContext().checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationsPermissionCallback");
            return;
        }
        notificationsGetPermissionState(call);
    }
    @PermissionCallback
    private void notificationsPermissionCallback(PluginCall call) {
        notificationsGetPermissionState(call);
    }
    @PluginMethod public void openSystemNotificationSettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            i.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            JSObject r = new JSObject(); r.put("opened", true); call.resolve(r);
        } catch (Exception e) { call.reject("settings failed: " + e.getMessage()); }
    }
    private static boolean isSafeHttpsUrl(String raw) {
        if (raw == null) return false;
        String s = raw.trim();
        if (s.isEmpty()) return false;
        for (int i = 0; i < s.length(); i++) {
            char ch = s.charAt(i);
            if (ch <= 0x1f || ch == 0x7f) return false;
        }
        try {
            Uri u = Uri.parse(s);
            if (u == null || !"https".equalsIgnoreCase(u.getScheme())) return false;
            String host = u.getHost();
            return host != null && !host.trim().isEmpty();
        } catch (Exception e) {
            return false;
        }
    }
    private static String sanitizeNotifRouteExtra(String raw) {
        if (raw == null) return "";
        String s = raw.trim();
        if (s.isEmpty() || s.startsWith("//") || s.contains("..")) return "";
        for (int i = 0; i < s.length(); i++) {
            char ch = s.charAt(i);
            if (ch <= 0x1f || ch == 0x7f) return "";
        }
        if (s.startsWith("/")) s = s.substring(1);
        if (s.isEmpty() || s.contains(":")) return "";
        return s;
    }
    private static Bitmap downloadRichNotifBitmap(String urlStr) {
        if (!isSafeHttpsUrl(urlStr)) return null;
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr.trim());
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(7000);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent", "SAAD-Android/1.0");
            if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) return null;
            URL finalUrl = conn.getURL();
            if (finalUrl == null || !"https".equalsIgnoreCase(finalUrl.getProtocol())) return null;
            long contentLen = conn.getContentLengthLong();
            if (contentLen > MAX_NOTIF_IMAGE_BYTES) return null;
            String ctype = conn.getContentType();
            if (ctype != null && !ctype.trim().isEmpty()) {
                String lower = ctype.toLowerCase(Locale.ROOT);
                if (!lower.startsWith("image/") && !lower.startsWith("application/octet-stream")) {
                    return null;
                }
            }
            try (InputStream is = conn.getInputStream()) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int read;
                int total = 0;
                while ((read = is.read(buf)) != -1) {
                    total += read;
                    if (total > MAX_NOTIF_IMAGE_BYTES) return null;
                    baos.write(buf, 0, read);
                }
                byte[] data = baos.toByteArray();
                if (data.length == 0) return null;
                BitmapFactory.Options bounds = new BitmapFactory.Options();
                bounds.inJustDecodeBounds = true;
                BitmapFactory.decodeByteArray(data, 0, data.length, bounds);
                if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;
                int sample = 1;
                int maxDim = Math.max(bounds.outWidth, bounds.outHeight);
                while (maxDim / sample > MAX_NOTIF_IMAGE_DIM) {
                    sample *= 2;
                }
                BitmapFactory.Options opts = new BitmapFactory.Options();
                opts.inSampleSize = sample;
                opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
                return BitmapFactory.decodeByteArray(data, 0, data.length, opts);
            }
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
    @PluginMethod public void openExternalUrl(PluginCall call) {
        String raw = call.getString("url", "");
        JSObject ret = new JSObject();
        if (!isSafeHttpsUrl(raw)) {
            ret.put("opened", false);
            ret.put("reason", "invalid_url");
            call.resolve(ret);
            return;
        }
        final String url = raw.trim();
        Activity act = getActivity();
        Context ctx = act != null ? act : getContext();
        if (ctx == null) {
            ret.put("opened", false);
            ret.put("reason", "no_context");
            call.resolve(ret);
            return;
        }
        Runnable launch = () -> {
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                intent.addCategory(Intent.CATEGORY_BROWSABLE);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
                ret.put("opened", true);
                call.resolve(ret);
            } catch (Exception e) {
                ret.put("opened", false);
                ret.put("reason", "no_handler");
                call.resolve(ret);
            }
        };
        if (act != null) act.runOnUiThread(launch); else launch.run();
    }
    @PluginMethod public void showRichNotification(PluginCall call) {
        final Context ctx = getContext();
        final JSObject ret = new JSObject();
        if (ctx == null) {
            ret.put("shown", false);
            ret.put("reason", "no_context");
            call.resolve(ret);
            return;
        }
        if (Build.VERSION.SDK_INT >= 33
                && ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
            ret.put("shown", false);
            ret.put("reason", "permission_denied");
            call.resolve(ret);
            return;
        }
        try {
            if (!NotificationManagerCompat.from(ctx).areNotificationsEnabled()) {
                ret.put("shown", false);
                ret.put("reason", "notifications_disabled");
                call.resolve(ret);
                return;
            }
        } catch (Exception ignored) {}
        final String titleRaw = call.getString("title", "SAAD");
        final String bodyRaw = call.getString("body", "");
        final String title = (titleRaw == null || titleRaw.trim().isEmpty()) ? "SAAD" : titleRaw.trim();
        final String body = bodyRaw == null ? "" : bodyRaw.trim();
        final String imageUrlRaw = call.getString("imageUrl", "");
        final String imageUrl = isSafeHttpsUrl(imageUrlRaw) ? imageUrlRaw.trim() : "";
        final String safeRoute = sanitizeNotifRouteExtra(call.getString("route", ""));
        final String linkRaw = call.getString("link", "");
        final String safeLink = isSafeHttpsUrl(linkRaw) ? linkRaw.trim() : "";
        Integer reqIdObj = call.getInt("id", 0);
        int reqId = reqIdObj == null ? 0 : reqIdObj;
        final int notifId = reqId >= RICH_NOTIF_ID_BASE
            ? reqId
            : RICH_NOTIF_ID_BASE
                + ((int) (System.currentTimeMillis() & 0x3fffffffL) % 500000) * 100
                + (richNotifSeq.getAndIncrement() & 0x3f);

        richNotifExecutor.execute(() -> {
            try {
                SaadNotificationChannels.ensure(ctx);
                Bitmap bmp = imageUrl.isEmpty() ? null : downloadRichNotifBitmap(imageUrl);
                Intent open = new Intent(ctx, MainActivity.class);
                open.setAction(ACTION_OPEN_NOTIFICATION);
                open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                if (!safeRoute.isEmpty()) open.putExtra(EXTRA_NOTIF_ROUTE, safeRoute);
                if (!safeLink.isEmpty()) open.putExtra(EXTRA_NOTIF_LINK, safeLink);
                open.putExtra(EXTRA_NOTIF_ID, notifId);
                int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
                    | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
                PendingIntent contentPi = PendingIntent.getActivity(ctx, notifId, open, piFlags);

                NotificationCompat.Builder builder =
                    new NotificationCompat.Builder(ctx, SaadNotificationChannels.GENERAL)
                        .setSmallIcon(R.drawable.ic_stat_saad)
                        .setContentTitle(title)
                        .setContentText(body)
                        .setColor(ContextCompat.getColor(ctx, R.color.saad_crimson))
                        .setContentIntent(contentPi)
                        .setAutoCancel(true)
                        .setPriority(NotificationCompat.PRIORITY_HIGH)
                        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC);

                if (bmp != null) {
                    builder.setLargeIcon(bmp);
                    builder.setStyle(new NotificationCompat.BigPictureStyle()
                        .bigPicture(bmp)
                        .bigLargeIcon((Bitmap) null)
                        .setBigContentTitle(title)
                        .setSummaryText(body));
                } else if (!body.isEmpty()) {
                    builder.setStyle(new NotificationCompat.BigTextStyle().bigText(body));
                }

                NotificationManager nm =
                    (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm == null) {
                    ret.put("shown", false);
                    ret.put("reason", "no_notification_manager");
                    call.resolve(ret);
                    return;
                }
                nm.notify(notifId, builder.build());
                ret.put("shown", true);
                ret.put("withImage", bmp != null);
                ret.put("id", notifId);
                call.resolve(ret);
            } catch (Exception e) {
                ret.put("shown", false);
                ret.put("reason", "notify_failed");
                call.resolve(ret);
            }
        });
    }
    @PluginMethod public void consumePendingNotificationTarget(PluginCall call) {
        JSObject payload = pendingNotificationTarget;
        pendingNotificationTarget = null;
        if (payload != null) call.resolve(payload);
        else {
            JSObject empty = new JSObject();
            empty.put("hasTarget", false);
            call.resolve(empty);
        }
    }
    @PluginMethod public void storageGetBreakdown(PluginCall call) {
        new Thread(() -> {
            try { call.resolve(new JSObject(
                SaadDownloadStore.breakdown(getContext()).toString())); }
            catch (Exception e) { call.reject("storage failed: " + e.getMessage()); }
        }).start();
    }
    @PluginMethod public void storageClearCategory(PluginCall call) {
        String category = call.getString("category", "cache");
        new Thread(() -> {
            try { call.resolve(new JSObject(
                SaadDownloadStore.clearCategory(getContext(), category).toString())); }
            catch (Exception e) { call.reject("storage failed: " + e.getMessage()); }
        }).start();
    }
    @PluginMethod public void widgetsSyncSnapshot(PluginCall call) {
        new Thread(() -> {
            try {
                org.json.JSONObject incoming = new org.json.JSONObject(call.getData().toString());
                org.json.JSONObject snap = new org.json.JSONObject();
                snap.put("locale", incoming.optString("locale", "ar"));
                snap.put("isRtl", incoming.optBoolean("isRtl", true));
                // Allow-list display/progress fields only; never persist raw R2/file/excerpt URLs
                org.json.JSONObject inBook = incoming.optJSONObject("continueReading");
                if (inBook != null && !inBook.optString("bookId").isEmpty()) {
                    org.json.JSONObject book = new org.json.JSONObject();
                    String bid = inBook.optString("bookId");
                    book.put("bookId", bid);
                    book.put("origin", "local_device".equals(inBook.optString("origin")) ? "local_device" : "safaqat_cloud");
                    book.put("title", inBook.optString("title"));
                    book.put("author", inBook.optString("author"));
                    book.put("progressPercent", Math.max(0, Math.min(100, inBook.optLong("progressPercent", 0))));
                    book.put("currentPage", Math.max(0, inBook.optLong("currentPage", 0)));
                    book.put("totalPages", Math.max(0, inBook.optLong("totalPages", 0)));
                    book.put("coverThumbPath", SaadWidgetDataStore.cacheThumb(
                        getContext(), "book_" + bid, inBook.optString("coverUrl")));
                    snap.put("continueReading", book);
                }
                org.json.JSONArray inList = incoming.optJSONArray("continueReadingList");
                if (inList != null) {
                    org.json.JSONArray cleanList = new org.json.JSONArray();
                    for (int i = 0; i < inList.length() && cleanList.length() < 4; i++) {
                        org.json.JSONObject row = inList.optJSONObject(i);
                        if (row == null) continue;
                        String bid = row.optString("bookId", "").trim();
                        String title = row.optString("title", "").trim();
                        if (bid.isEmpty() || bid.contains("..") || title.isEmpty()) continue;
                        org.json.JSONObject clean = new org.json.JSONObject();
                        clean.put("bookId", bid.length() > 200 ? bid.substring(0, 200) : bid);
                        clean.put("origin", "local_device".equals(row.optString("origin")) ? "local_device" : "safaqat_cloud");
                        clean.put("title", title.length() > 140 ? title.substring(0, 140) : title);
                        String author = row.optString("author", "").trim();
                        clean.put("author", author.length() > 100 ? author.substring(0, 100) : author);
                        clean.put("progressPercent", Math.max(0, Math.min(100, row.optLong("progressPercent", 0))));
                        clean.put("currentPage", Math.max(0, row.optLong("currentPage", 0)));
                        clean.put("totalPages", Math.max(0, row.optLong("totalPages", 0)));
                        clean.put("coverThumbPath", SaadWidgetDataStore.cacheThumb(
                            getContext(), "book_" + bid, row.optString("coverUrl")));
                        cleanList.put(clean);
                    }
                    snap.put("continueReadingList", cleanList);
                }
                org.json.JSONObject inEp = incoming.optJSONObject("podcast");
                if (inEp != null && !inEp.optString("episodeId").isEmpty()) {
                    org.json.JSONObject ep = new org.json.JSONObject();
                    String eid = inEp.optString("episodeId");
                    ep.put("episodeId", eid);
                    ep.put("title", inEp.optString("title"));
                    ep.put("showTitle", inEp.optString("showTitle"));
                    ep.put("isPlaying", inEp.optBoolean("isPlaying", false));
                    ep.put("positionMs", Math.max(0, inEp.optLong("positionMs", 0)));
                    ep.put("durationMs", Math.max(0, inEp.optLong("durationMs", 0)));
                    ep.put("coverThumbPath", SaadWidgetDataStore.cacheThumb(
                        getContext(), "ep_" + eid, inEp.optString("coverUrl")));
                    String audioUrl = inEp.optString("audioUrl", "");
                    if (audioUrl.startsWith("https://")
                            || (audioUrl.startsWith("file://")
                                && audioUrl.contains("saad_podcast_offline"))) {
                        ep.put("audioUrl", audioUrl);
                    }
                    snap.put("podcast", ep);
                }
                org.json.JSONObject inStats = incoming.optJSONObject("stats");
                if (inStats != null) snap.put("stats", inStats);
                SaadWidgetDataStore.saveSnapshot(getContext(), snap);
                SaadWidgetDataStore.updateAll(getContext());
                SaadQuickSettingsTileService.refresh(getContext());
                JSObject r = new JSObject(); r.put("synced", true); call.resolve(r);
            } catch (Exception e) { call.reject("widgets sync failed: " + e.getMessage()); }
        }).start();
    }
    @PluginMethod public void statsGetNativeDelta(PluginCall call) {
        try { call.resolve(new JSObject(
            SaadWidgetDataStore.statsStore(getContext()).toString())); }
        catch (Exception e) { call.reject("stats failed: " + e.getMessage()); }
    }
    @PluginMethod public void statsGetNativeSummary(PluginCall call) {
        try {
            org.json.JSONObject root = SaadWidgetDataStore.statsStore(getContext());
            org.json.JSONObject days = root.optJSONObject("days");
            long total = 0; String today = new java.text.SimpleDateFormat(
                "yyyy-MM-dd", java.util.Locale.US).format(new java.util.Date());
            if (days != null) {
                java.util.Iterator<String> it = days.keys();
                while (it.hasNext()) total += days.optLong(it.next(), 0);
            }
            JSObject r = new JSObject();
            r.put("todayListeningSeconds", days == null ? 0 : days.optLong(today, 0));
            r.put("totalListeningSeconds", total);
            r.put("seq", root.optLong("seq", 0));
            call.resolve(r);
        } catch (Exception e) { call.reject("stats failed: " + e.getMessage()); }
    }
    @PluginMethod public void widgetsCanPin(PluginCall call) {
        JSObject r = new JSObject();
        r.put("supported", android.os.Build.VERSION.SDK_INT >= 26
            && android.appwidget.AppWidgetManager.getInstance(getContext())
                .isRequestPinAppWidgetSupported());
        call.resolve(r);
    }
    @PluginMethod public void widgetsRequestPin(PluginCall call) {
        String type = call.getString("widgetType", "stats");
        Class<?> provider = "reading".equals(type)
            ? com.safaqatkitabiya.saad.widgets.SaadContinueReadingWidgetProvider.class
            : "podcast".equals(type)
            ? com.safaqatkitabiya.saad.widgets.SaadPodcastWidgetProvider.class
            : com.safaqatkitabiya.saad.widgets.SaadStatsWidgetProvider.class;
        JSObject r = new JSObject();
        boolean ok = false;
        try {
            if (android.os.Build.VERSION.SDK_INT >= 26) {
                SaadBiometricLockManager.suppressNextRelock();
                ok = android.appwidget.AppWidgetManager.getInstance(getContext())
                    .requestPinAppWidget(new android.content.ComponentName(getContext(), provider),
                        null, null);
            }
        } catch (Exception ignored) {}
        r.put("requested", ok);
        call.resolve(r);
    }
    @PluginMethod public void widgetsGetDiagnostics(PluginCall call) {
        JSObject r = new JSObject();
        r.put("readingWidgets", SaadWidgetDataStore.installedCount(getContext(),
            com.safaqatkitabiya.saad.widgets.SaadContinueReadingWidgetProvider.class));
        r.put("podcastWidgets", SaadWidgetDataStore.installedCount(getContext(),
            com.safaqatkitabiya.saad.widgets.SaadPodcastWidgetProvider.class));
        r.put("statsWidgets", SaadWidgetDataStore.installedCount(getContext(),
            com.safaqatkitabiya.saad.widgets.SaadStatsWidgetProvider.class));
        r.put("lastUpdateMs", getContext().getSharedPreferences("saad_widgets",
            android.content.Context.MODE_PRIVATE).getLong("lastUpdateMs", 0));
        call.resolve(r);
    }
    private void emitDeepLink(JSObject payload) {
        Activity act = getActivity();
        if (act == null) { pendingDeepLink = payload; return; }
        act.runOnUiThread(() -> {
            JSObject d = new JSObject();
            d.put("type", "deepLinkReceived");
            d.put("url", payload.optString("url", ""));
            d.put("source", payload.optString("source", ""));
            notifyListeners("nativeEvent", d);
        });
    }
    private static void queueDeepLink(Activity activity, String url, String source, boolean isColdStart) {
        if (url == null || url.isEmpty()) return;
        lastDeepLinkUrl = url;
        JSObject payload = new JSObject();
        payload.put("hasLink", true);
        payload.put("url", url);
        payload.put("source", source);
        payload.put("timestamp", System.currentTimeMillis());
        SaadNativePlugin inst = activeInstance;
        if (isColdStart || inst == null) pendingDeepLink = payload;
        else inst.emitDeepLink(payload);
    }

    public static void handleIntentFromActivity(Activity activity, Intent intent, boolean isColdStart) {
        if (activity == null || intent == null) return;

        String action = intent.getAction();
        Uri uri = null;

        /* Task 12 isolated paths first: selected text and QS tile
           long-press preferences never reach file/deep-link handling. */
        if (Intent.ACTION_PROCESS_TEXT.equals(action)) {
            handleProcessText(activity, intent, isColdStart);
            return;
        }
        if ("android.service.quicksettings.action.QS_TILE_PREFERENCES".equals(action)) {
            queueDeepLink(activity, "saad://system-shortcuts", "quick_tile", isColdStart);
            return;
        }
        if (ACTION_OPEN_NOTIFICATION.equals(action)
                || intent.hasExtra(EXTRA_NOTIF_ROUTE)
                || intent.hasExtra(EXTRA_NOTIF_LINK)) {
            String notifRoute = intent.getStringExtra(EXTRA_NOTIF_ROUTE);
            String notifLink = intent.getStringExtra(EXTRA_NOTIF_LINK);
            int notifId = intent.getIntExtra(EXTRA_NOTIF_ID, 0);
            intent.removeExtra(EXTRA_NOTIF_ROUTE);
            intent.removeExtra(EXTRA_NOTIF_LINK);
            intent.removeExtra(EXTRA_NOTIF_ID);
            if (ACTION_OPEN_NOTIFICATION.equals(action)) intent.setAction(Intent.ACTION_MAIN);
            String safeRoute = sanitizeNotifRouteExtra(notifRoute);
            String safeLink = isSafeHttpsUrl(notifLink) ? notifLink.trim() : "";
            if (!safeRoute.isEmpty() || !safeLink.isEmpty()) {
                JSObject payload = new JSObject();
                payload.put("hasTarget", true);
                payload.put("route", safeRoute);
                payload.put("link", safeLink);
                payload.put("id", notifId);
                payload.put("timestamp", System.currentTimeMillis());
                SaadNativePlugin inst = activeInstance;
                if (isColdStart || inst == null || SaadBiometricLockManager.isCurrentlyLocked()) {
                    pendingNotificationTarget = payload;
                } else {
                    JSObject d = new JSObject();
                    d.put("type", "notificationTapped");
                    d.put("route", safeRoute);
                    d.put("link", safeLink);
                    d.put("id", notifId);
                    d.put("timestamp", payload.optLong("timestamp", 0));
                    Activity a = inst.getActivity();
                    if (a != null) a.runOnUiThread(() -> inst.notifyListeners("nativeEvent", d));
                    else inst.notifyListeners("nativeEvent", d);
                }
                return;
            }
        }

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

        /* Task 6: shortcut extra / deep link, only after the Task 5 file
           check below decides this is not an incoming file. */
        String shortcutUri = intent.getStringExtra("saad_shortcut_uri");
        if (shortcutUri != null && !shortcutUri.isEmpty()) {
            queueDeepLink(activity, shortcutUri, "shortcut", isColdStart);
            return;
        }
        if (uri == null) return;

        String scheme = uri.getScheme();
        if (scheme == null) return;
        String lowerScheme = scheme.toLowerCase(Locale.ROOT);
        if (!"content".equals(lowerScheme) && !"file".equals(lowerScheme)) {
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            boolean ours = "saad".equals(lowerScheme)
                || ("https".equals(lowerScheme) && (host.equals("safaqatkitabiya.com")
                    || host.equals("www.safaqatkitabiya.com")
                    || host.equals("app.safaqatkitabiya.com")));
            if (ours) queueDeepLink(activity, uri.toString(),
                "saad".equals(lowerScheme) ? "custom_scheme" : "app_link", isColdStart);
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
        act.runOnUiThread(() -> { notifyListeners("incomingFile", payload, true); JSObject d = new JSObject(); d.put("type", "incomingFileReady"); try { org.json.JSONObject merged = new org.json.JSONObject(payload.toString()); java.util.Iterator<String> it = merged.keys(); while (it.hasNext()) { String k = it.next(); d.put(k, merged.get(k)); } } catch (Exception ignored) {} notifyListeners("nativeEvent", d); });
    }

    private static JSObject errorPayload(String code) {
        JSObject e = new JSObject(); e.put("hasFile", false); e.put("errorCode", code); return e;
    }
    /* Task 5: stream-copy into private filesDir/local_books with SHA-256
       dedupe + magic-byte validation. Cloud vault is never touched here;
       incoming files are local_device and never cloud-shielded. */
    private static JSObject readIncomingUri(Activity activity, Uri uri, String fallbackMime) {
        File tmp = null;
        try {
            ContentResolver cr = activity.getContentResolver();
            String mimeType = cr.getType(uri);
            if (mimeType == null || mimeType.trim().isEmpty())
                mimeType = fallbackMime != null ? fallbackMime : "application/octet-stream";
            String fileName = null; long declaredSize = -1;
            try (Cursor c = cr.query(uri, new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    int ni = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    int si = c.getColumnIndex(OpenableColumns.SIZE);
                    if (ni >= 0) fileName = c.getString(ni);
                    if (si >= 0 && !c.isNull(si)) declaredSize = c.getLong(si);
                }
            } catch (Exception ignored) {}
            if (fileName == null || fileName.trim().isEmpty()) {
                String seg = uri.getLastPathSegment();
                fileName = (seg != null && !seg.trim().isEmpty()) ? seg : ("book_" + System.currentTimeMillis() + ".pdf");
            }
            if (declaredSize > MAX_IMPORT_BYTES) return errorPayload("too_large");
            String lowerName = fileName.toLowerCase(Locale.ROOT);
            String lowerMime = mimeType.toLowerCase(Locale.ROOT);
            String format = (lowerName.endsWith(".epub") || lowerMime.contains("epub")) ? "epub"
                : (lowerName.endsWith(".txt") || lowerMime.startsWith("text/")) ? "txt"
                : (lowerName.endsWith(".pdf") || lowerMime.contains("pdf")) ? "pdf" : "";
            if (format.isEmpty()) return errorPayload("unsupported");

            File dir = localBooksDir(activity);
            tmp = new File(dir, ".tmp-" + System.currentTimeMillis());
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long total = 0; byte[] head = new byte[8]; int headLen = 0;
            try (InputStream is = cr.openInputStream(uri); FileOutputStream out = new FileOutputStream(tmp)) {
                if (is == null) return errorPayload("corrupt");
                byte[] buffer = new byte[65536]; int read;
                while ((read = is.read(buffer)) != -1) {
                    total += read;
                    if (total > MAX_IMPORT_BYTES) { tmp.delete(); return errorPayload("too_large"); }
                    if (headLen < 8) { int n = Math.min(8 - headLen, read); System.arraycopy(buffer, 0, head, headLen, n); headLen += n; }
                    digest.update(buffer, 0, read);
                    out.write(buffer, 0, read);
                }
            }
            boolean magicOk = "pdf".equals(format)
                ? headLen >= 5 && head[0] == '%' && head[1] == 'P' && head[2] == 'D' && head[3] == 'F' && head[4] == '-'
                : "epub".equals(format)
                ? headLen >= 4 && head[0] == 0x50 && head[1] == 0x4B && head[2] == 0x03 && head[3] == 0x04
                : headLen > 0 && head[0] != 0;
            if (!magicOk || total == 0) { tmp.delete(); return errorPayload("corrupt"); }
            StringBuilder hex = new StringBuilder();
            for (byte b : digest.digest()) hex.append(String.format(Locale.ROOT, "%02x", b));
            String sha = hex.toString();
            String localFileName = sha + "." + format;
            File dest = new File(dir, localFileName);
            boolean already = dest.exists();
            if (already) tmp.delete();
            else if (!tmp.renameTo(dest)) { tmp.delete(); return errorPayload("corrupt"); }
            JSObject payload = new JSObject();
            payload.put("hasFile", true);
            payload.put("id", "local_" + sha.substring(0, 16));
            payload.put("name", fileName);
            payload.put("fileName", fileName);
            payload.put("title", fileName.replaceAll("(?i)\\\\.(pdf|epub|txt)$", "").replaceAll("[_-]+", " ").trim());
            payload.put("mimeType", mimeType);
            payload.put("format", format);
            payload.put("size", total);
            payload.put("sizeBytes", total);
            payload.put("sha256", sha);
            payload.put("alreadyImported", already);
            payload.put("origin", "local_device");
            String authority = uri.getAuthority() == null ? "" : uri.getAuthority();
            payload.put("importSource",
                authority.contains("com.google.android.apps.docs") ? "google_drive" : "device");
            payload.put("localFileName", localFileName);
            payload.put("localPath", dest.getAbsolutePath());
            return payload;
        } catch (Exception e) {
            if (tmp != null) tmp.delete();
            return errorPayload("corrupt");
        }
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
import android.app.assist.AssistContent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Bundle;
import android.util.Log;
import android.view.KeyEvent;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;
import com.safaqatkitabiya.saad.security.SaadBiometricLockManager;

import java.io.PrintWriter;
import java.io.StringWriter;

public class MainActivity extends BridgeActivity {

    private static final String CRASH_PREFS = "saad_crash_diag";
    private static final String KEY_LAST_CRASH = "last_crash_trace";
    private static boolean crashHandlerInstalled = false;
    private static volatile boolean appReady = false;
    private static volatile long splashStartMs = 0;
    public static void markAppReady() { appReady = true; }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Crash recorder FIRST: a failure in splash/theme setup must be recorded.
        try { installCrashRecorder(); } catch (Throwable ignored) {}
        appReady = false;
        splashStartMs = System.currentTimeMillis();
        try {
            SplashScreen splash = SplashScreen.installSplashScreen(this);
            // Splash never traps the app: JS notifyAppReady() -> markAppReady()
            // releases it early, and the 1800ms cap releases it regardless.
            splash.setKeepOnScreenCondition(() -> !appReady && System.currentTimeMillis() - splashStartMs < 1800);
        } catch (Throwable t) {
            // Never let splash setup kill launch; restore the AppCompat theme
            // BridgeActivity requires and continue without the splash API.
            Log.e("SAAD_SPLASH", "installSplashScreen failed, continuing", t);
            try { setTheme(R.style.AppTheme_NoActionBar); } catch (Throwable ignored) {}
        }

        String previousCrash = null;
        try {
            SharedPreferences prefs = getSharedPreferences(CRASH_PREFS, MODE_PRIVATE);
            previousCrash = prefs.getString(KEY_LAST_CRASH, null);
            if (previousCrash != null && !previousCrash.trim().isEmpty()) {
                prefs.edit().remove(KEY_LAST_CRASH).apply();
            }
        } catch (Throwable ignored) { previousCrash = null; }
        if (previousCrash != null && !previousCrash.trim().isEmpty()) {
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
        } catch (Throwable t) {
            String trace = stackTraceToString(t);
            Log.e("SAAD_CRASH", trace);
            try { showCrashDiagnostics(trace); } catch (Throwable ignored) {}
            return;
        }
        // Optional native layers are isolated: a failure in any one of them
        // degrades that feature only, it must never take the whole app down.
        try { setupNativeFeel(); } catch (Throwable t) { Log.e("SAAD_STARTUP", "setupNativeFeel", t); }
        try { SaadBiometricLockManager.attach(this); } catch (Throwable t) { Log.e("SAAD_STARTUP", "biometric attach", t); }
        try { SaadNativePlugin.handleIntentFromActivity(this, getIntent(), true); }
        catch (Throwable t) { Log.e("SAAD_STARTUP", "handleIntent", t); }
    }

    private void setupNativeFeel() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        boolean systemDark = (getResources().getConfiguration().uiMode
            & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        androidx.core.view.WindowInsetsControllerCompat ic =
            new androidx.core.view.WindowInsetsControllerCompat(getWindow(), getWindow().getDecorView());
        ic.setAppearanceLightStatusBars(!systemDark);
        ic.setAppearanceLightNavigationBars(!systemDark);
        if (android.os.Build.VERSION.SDK_INT < 35) {
            getWindow().setStatusBarColor(Color.TRANSPARENT);
            getWindow().setNavigationBarColor(Color.TRANSPARENT);
        }
        if (android.os.Build.VERSION.SDK_INT >= 29) getWindow().setNavigationBarContrastEnforced(false);
        ViewCompat.setOnApplyWindowInsetsListener(getWindow().getDecorView(), (view, windowInsets) -> {
            Insets bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            float density = getResources().getDisplayMetrics().density;
            JSObject data = new JSObject();
            data.put("type", "windowInsetsChanged");
            data.put("top", bars.top / density);
            data.put("bottom", bars.bottom / density);
            data.put("left", bars.left / density);
            data.put("right", bars.right / density);
            data.put("ime", ime.bottom / density);
            SaadNativePlugin.notifyNativeEvent(data);
            return windowInsets;
        });
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (SaadBiometricLockManager.isCurrentlyLocked()) {
                    moveTaskToBack(true); return;
                }
                JSObject data = new JSObject();
                data.put("type", "backPressed");
                SaadNativePlugin.notifyNativeEvent(data);
            }
        });
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        boolean dark = (newConfig.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        JSObject data = new JSObject();
        data.put("type", "systemThemeChanged");
        data.put("isDarkModeSystem", dark);
        SaadNativePlugin.notifyNativeEvent(data);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        if (SaadNativePlugin.isVolumeNavActive()
                && (code == KeyEvent.KEYCODE_VOLUME_DOWN || code == KeyEvent.KEYCODE_VOLUME_UP)) {
            if (event.getAction() == KeyEvent.ACTION_DOWN && SaadNativePlugin.acceptVolumeKey()) {
                JSObject data = new JSObject();
                data.put("type", "readerVolumeKey");
                data.put("direction", code == KeyEvent.KEYCODE_VOLUME_DOWN ? "down" : "up");
                data.put("repeatCount", event.getRepeatCount());
                SaadNativePlugin.notifyNativeEvent(data);
            }
            return true; // swallow DOWN+UP: no volume UI, no device volume change
        }
        return super.dispatchKeyEvent(event);
    }
    @Override
    public void onMultiWindowModeChanged(boolean isInMultiWindowMode, Configuration newConfig) {
        super.onMultiWindowModeChanged(isInMultiWindowMode, newConfig);
        float density = getResources().getDisplayMetrics().density;
        JSObject data = new JSObject();
        data.put("type", "multiWindowChanged");
        data.put("isInMultiWindow", isInMultiWindowMode);
        data.put("widthDp", Math.round(getResources().getDisplayMetrics().widthPixels / density));
        data.put("heightDp", Math.round(getResources().getDisplayMetrics().heightPixels / density));
        SaadNativePlugin.notifyNativeEvent(data);
    }
    @Override public void onProvideAssistContent(AssistContent outContent) {
        if (SaadNativePlugin.isCloudShieldActive()) { outContent.setWebUri(null); outContent.setStructuredData(null); return; }
        super.onProvideAssistContent(outContent);
    }
    @Override public void onProvideAssistData(Bundle data) {
        if (SaadNativePlugin.isCloudShieldActive()) { data.clear(); return; }
        super.onProvideAssistData(data);
    }
    @Override public void onResume() {
        super.onResume();
        try { SaadBiometricLockManager.onResume(this); } catch (Throwable t) { Log.e("SAAD_STARTUP", "biometric onResume", t); }
    }
    @Override public void onPause() {
        try { SaadBiometricLockManager.onPause(this); } catch (Throwable t) { Log.e("SAAD_STARTUP", "biometric onPause", t); }
        super.onPause();
    }
    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == SaadNativePlugin.DRIVE_AUTH_REQUEST_CODE) {
            try { SaadNativePlugin.handleDriveAuthResult(this, resultCode, data); }
            catch (Throwable t) { Log.e("SAAD_STARTUP", "drive auth result", t); }
        }
    }
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        try { SaadNativePlugin.handleIntentFromActivity(this, intent, false); }
        catch (Throwable t) { Log.e("SAAD_STARTUP", "onNewIntent", t); }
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
        title.setTextColor(Color.parseColor("#9E1B32"));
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
    <color name="saad_crimson">#9E1B32</color>
    <color name="saad_crimson_dark">#7E1428</color>
    <color name="saad_crimson_accent">#C13A52</color>
    <color name="colorPrimary">#9E1B32</color>
    <color name="colorPrimaryDark">#7E1428</color>
    <color name="colorAccent">#C13A52</color>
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
"ic_shortcut_continue_book.xml": `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="48dp" android:height="48dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#9E1B32" android:pathData="M12,2a10,10 0,1 0,0.01 0z"/>
    <path android:fillColor="#FFFFFF" android:pathData="M12,7.2C10.9,6.3 9.3,5.8 7,5.8v10.6c2.3,0 3.9,0.5 5,1.4 1.1,-0.9 2.7,-1.4 5,-1.4V5.8c-2.3,0 -3.9,0.5 -5,1.4zM12,15.9V8.6c0.9,-0.8 2.3,-1.2 3.8,-1.3v7.8c-1.5,0.1 -2.9,0.5 -3.8,0.8zM8.2,7.3c1.5,0.1 2.9,0.5 3.8,1.3v7.3c-0.9,-0.3 -2.3,-0.7 -3.8,-0.8z"/>
</vector>
`,
    "ic_shortcut_continue_podcast.xml": `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="48dp" android:height="48dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#9E1B32" android:pathData="M12,2a10,10 0,1 0,0.01 0z"/>
    <path android:fillColor="#00000000" android:strokeColor="#FFFFFF" android:strokeWidth="1.8" android:strokeLineCap="round" android:pathData="M16.85,18.58a9,9 0,1 0,-9.7 0"/>
    <path android:fillColor="#00000000" android:strokeColor="#FFFFFF" android:strokeWidth="1.8" android:strokeLineCap="round" android:pathData="M8,14a5,5 0,1 1,8 0"/>
    <path android:fillColor="#FFFFFF" android:pathData="M12,9.9a1.1,1.1 0,1 0,0.01 0z"/>
    <path android:fillColor="#FFFFFF" android:pathData="M13,17a1,1 0,1 0,-2 0l0.5,4.5a0.5,0.5 0,1 0,1 0z"/>
</vector>
`,
    "ic_shortcut_library.xml": `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="48dp" android:height="48dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#9E1B32" android:pathData="M12,2a10,10 0,1 0,0.01 0z"/>
    <path android:fillColor="#FFFFFF" android:pathData="M6.5,5.5h2.6v13H6.5zM10.3,5.5h2.6v13h-2.6zM14.6,6.1l2.5,-0.6 2.9,12.6 -2.5,0.6z"/>
</vector>
`,
    "ic_shortcut_open_local.xml": `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="48dp" android:height="48dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#9E1B32" android:pathData="M12,2a10,10 0,1 0,0.01 0z"/>
    <path android:fillColor="#FFFFFF" android:pathData="M7,4.5h6l4,4v11H7zM12.5,5.8v3.7h3.7zM11,10h2v2.5h2.5v2H13V17h-2v-2.5H8.5v-2H11z"/>
</vector>
`,
    "ic_stat_saad_podcast.xml": `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#00000000" android:strokeColor="#FFFFFF" android:strokeWidth="2" android:strokeLineCap="round" android:pathData="M16.85,18.58a9,9 0,1 0,-9.7 0"/>
    <path android:fillColor="#00000000" android:strokeColor="#FFFFFF" android:strokeWidth="2" android:strokeLineCap="round" android:pathData="M8,14a5,5 0,1 1,8 0"/>
    <path android:fillColor="#FFFFFF" android:pathData="M12,9.9a1.1,1.1 0,1 0,0.01 0z"/>
    <path android:fillColor="#FFFFFF" android:pathData="M13,17a1,1 0,1 0,-2 0l0.5,4.5a0.5,0.5 0,1 0,1 0z"/>
</vector>
`,
    "ic_media_rewind_15.xml": `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#FFFFFF" android:pathData="M11.99,5V1L7,6L11.99,11V7C15.31,7 18,9.69 18,13C18,16.31 15.31,19 11.99,19C8.68,19 6,16.31 6,13H4C4,17.42 7.58,21 11.99,21C16.41,21 20,17.42 20,13C20,8.58 16.41,5 11.99,5Z"/>
</vector>
`,
    "ic_media_forward_15.xml": `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#FFFFFF" android:pathData="M12.01,5V1L17,6L12.01,11V7C8.69,7 6,9.69 6,13C6,16.31 8.69,19 12.01,19C15.32,19 18,16.31 18,13H20C20,17.42 16.42,21 12.01,21C7.59,21 4,17.42 4,13C4,8.58 7.59,5 12.01,5Z"/>
</vector>
`,
    "ic_stat_saad_download.xml": `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#FFFFFF" android:pathData="M11,3h2v10.2l3.6,-3.6L18,11l-6,6 -6,-6 1.4,-1.4L11,13.2zM5,19h14v2H5z"/>
</vector>
`,
    "ic_stat_saad_reminder.xml": `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#FFFFFF" android:pathData="M12,22c1.1,0 2,-0.9 2,-2h-4c0,1.1 0.9,2 2,2zM18,16v-5c0,-3.1 -1.6,-5.6 -4.5,-6.3V4c0,-0.8 -0.7,-1.5 -1.5,-1.5S10.5,3.2 10.5,4v0.7C7.6,5.4 6,7.9 6,11v5l-2,2v1h16v-1z"/>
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

  // اسم التطبيق الظاهر في المشغّل والمتجر
  const stringsPath = path.join(valuesDir, "strings.xml");
  if (fs.existsSync(stringsPath)) {
    let strings = fs.readFileSync(stringsPath, "utf8");
    const appDisplayName = "SAAD"; // الاسم الظاهر SAAD فقط بالإنجليزية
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


  // Android per-app language resources (approved scope: ar/en/tr only)
  const xmlDir = path.join(RES_DIR, "xml");
  ensureDir(xmlDir);
  fs.writeFileSync(path.join(xmlDir, "locales_config.xml"), `<?xml version="1.0" encoding="utf-8"?>
<locale-config xmlns:android="http://schemas.android.com/apk/res/android">
    <locale android:name="ar" />
    <locale android:name="en" />
    <locale android:name="tr" />
</locale-config>
`, "utf8");
  // Task 5 FileProvider: local books + share cache only, never cloud vault
  fs.writeFileSync(path.join(xmlDir, "file_paths.xml"), `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <files-path name="local_books" path="local_books/" />
    <cache-path name="share_cache" path="share/" />
</paths>
`, "utf8");
  // Task 8: Android Auto media app descriptor (podcast browse tree)
  fs.writeFileSync(path.join(xmlDir, "automotive_app_desc.xml"), `<?xml version="1.0" encoding="utf-8"?>
<automotiveApp>
    <uses name="media"/>
</automotiveApp>
`, "utf8");
  // Task 6: static icon shortcuts (library + import local)
  fs.writeFileSync(path.join(xmlDir, "shortcuts.xml"), `<?xml version="1.0" encoding="utf-8"?>
<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">
    <shortcut
        android:shortcutId="shortcut_library"
        android:enabled="true"
        android:icon="@drawable/ic_shortcut_library"
        android:shortcutShortLabel="@string/shortcut_library"
        android:shortcutLongLabel="@string/shortcut_library">
        <intent
            android:action="android.intent.action.VIEW"
            android:data="saad://library"
            android:targetPackage="com.safaqatkitabiya.saad"
            android:targetClass="com.safaqatkitabiya.saad.MainActivity" />
    </shortcut>
    <shortcut
        android:shortcutId="shortcut_import_local"
        android:enabled="true"
        android:icon="@drawable/ic_shortcut_open_local"
        android:shortcutShortLabel="@string/shortcut_import_local"
        android:shortcutLongLabel="@string/shortcut_import_local">
        <intent
            android:action="android.intent.action.VIEW"
            android:data="saad://import-local"
            android:targetPackage="com.safaqatkitabiya.saad"
            android:targetClass="com.safaqatkitabiya.saad.MainActivity" />
    </shortcut>
</shortcuts>
`, "utf8");
  const localeStrings = {
    "values": { language: "Interface language", system: "Automatic (device language)",
      shortcut_library: "My library", shortcut_import_local: "Open a book from device",
      shortcut_continue_reading: "Continue reading", shortcut_continue_listening: "Continue listening",
      general_channel: "SAAD notifications",
      podcast_channel: "Podcast playback", podcast_rewind_15: "Rewind 15 seconds", podcast_forward_15: "Forward 15 seconds", podcast_sleep_timer: "Sleep timer", podcast_audio_error: "Could not play audio right now", auto_root: "SAAD Podcasts", auto_continue: "Continue listening", auto_latest: "Latest episodes", auto_shows: "Shows", cast_connecting: "Connecting…", cast_connected: "Connected", cast_needs_internet: "Casting needs an internet connection", downloads_channel: "Background downloads", reminders_channel: "Daily reading reminder", download_done: "Download complete", download_pause: "Pause", download_cancel: "Cancel", reminder_title: "Your daily reading", reminder_text: "Time for your daily reading", reminder_text_book: "Time for your daily reading — continue %1$s", reminder_continue: "Continue reading", reminder_snooze: "Snooze 30 minutes", auto_downloaded: "Downloaded offline" , widget_reading_name: "Continue reading", widget_podcast_name: "Podcast player", widget_stats_name: "My SAAD stats", widget_stats_title: "My stats today", widget_streak: "day streak", widget_continue: "Continue", widget_reading_empty: "Start your reading journey in SAAD", widget_podcast_empty: "Choose a podcast episode", widget_lbl_reading: "Reading", widget_lbl_podcast: "Audio", widget_lbl_pages: "Pages", widget_play: "Play", widget_pause: "Pause", widget_cfg_title: "Widget settings", widget_cfg_glass: "Glass style", widget_cfg_clear: "Clear", widget_cfg_frosted: "Frosted", widget_cfg_solid: "Crisp", widget_cfg_cover: "Cover image", widget_cfg_artwork_bg: "Artwork background", widget_cfg_show: "Show", widget_cfg_hide: "Hide", widget_cfg_reading_mode: "Reading layout (large)", widget_cfg_list: "Book list", widget_cfg_single: "Single book", widget_cfg_stats_focus: "Focus", widget_cfg_today: "Today", widget_cfg_streak: "Streak", widget_cfg_podcast_controls: "Playback controls", widget_cfg_save: "Save", widget_cfg_cancel: "Cancel", widget_best_streak: "Best", widget_min: "m", widget_last7: "Last 7 days", widget_sample_title: "Continue reading", widget_sample_subtitle: "Live preview", lock_title: "Locked with biometrics", lock_subtitle: "Tap the icon to unlock", lock_retry: "Verification did not complete — tap the icon to try again", lock_unlock: "Unlock", lock_cancel: "Cancel", lock_enable_title: "Confirm to enable SAAD lock", lock_disable_title: "Confirm to disable SAAD lock", qs_tile_label: "Continue in SAAD", process_text_label: "In SAAD" },
    "values-ar": { language: "لغة الواجهة", system: "تلقائي (لغة الجهاز)",
      shortcut_library: "مكتبتي", shortcut_import_local: "افتح كتاباً من الجهاز",
      shortcut_continue_reading: "أكمل القراءة", shortcut_continue_listening: "أكمل الاستماع",
      general_channel: "إشعارات SAAD",
      podcast_channel: "تشغيل البودكاست", podcast_rewind_15: "ترجيع 15 ثانية", podcast_forward_15: "تقديم 15 ثانية", podcast_sleep_timer: "مؤقت النوم", podcast_audio_error: "تعذر تشغيل الصوت حالياً", auto_root: "بودكاست صفقات كتابية", auto_continue: "أكمل الاستماع", auto_latest: "أحدث الحلقات", auto_shows: "البرامج", cast_connecting: "جاري الاتصال…", cast_connected: "متصل", cast_needs_internet: "البث يتطلب إنترنت", downloads_channel: "التنزيلات بالخلفية", reminders_channel: "تذكير ورد القراءة اليومي", download_done: "اكتمل التنزيل", download_pause: "إيقاف مؤقت", download_cancel: "إلغاء", reminder_title: "وردك اليومي", reminder_text: "وقت وردك اليومي", reminder_text_book: "وقت وردك اليومي — أكمل قراءة %1$s", reminder_continue: "أكمل القراءة", reminder_snooze: "غفوة 30 دقيقة", auto_downloaded: "المحمّلة أوفلاين" , widget_reading_name: "أكمل القراءة", widget_podcast_name: "مشغل البودكاست", widget_stats_name: "إحصائياتي في صفقات", widget_stats_title: "إحصائياتي اليوم", widget_streak: "أيام متتالية", widget_continue: "أكمل", widget_reading_empty: "ابدأ رحلتك القرائية في SAAD", widget_podcast_empty: "اختر حلقة بودكاست للاستماع", widget_lbl_reading: "قراءة", widget_lbl_podcast: "استماع", widget_lbl_pages: "صفحات", widget_play: "تشغيل", widget_pause: "إيقاف مؤقت", widget_cfg_title: "ضبط الويدجت", widget_cfg_glass: "الشفافية", widget_cfg_clear: "شفاف", widget_cfg_frosted: "ضبابي", widget_cfg_solid: "أوضح", widget_cfg_cover: "صورة الغلاف", widget_cfg_artwork_bg: "خلفية الغلاف", widget_cfg_show: "إظهار", widget_cfg_hide: "إخفاء", widget_cfg_reading_mode: "عرض القراءة (الكبير)", widget_cfg_list: "قائمة كتب", widget_cfg_single: "كتاب واحد", widget_cfg_stats_focus: "التركيز", widget_cfg_today: "اليوم", widget_cfg_streak: "السلسلة", widget_cfg_podcast_controls: "أزرار التحكم", widget_cfg_save: "حفظ", widget_cfg_cancel: "إلغاء", widget_best_streak: "الأفضل", widget_min: "د", widget_last7: "آخر 7 أيام", widget_sample_title: "أكمل رحلتك في القراءة", widget_sample_subtitle: "معاينة حية", lock_title: "مغلق بالسمات الحيوية", lock_subtitle: "اضغط الأيقونة للفتح", lock_retry: "لم يكتمل التحقق، اضغط الأيقونة للمحاولة مجدداً", lock_unlock: "فتح القفل", lock_cancel: "إلغاء", lock_enable_title: "أكّد هويتك لتفعيل قفل SAAD", lock_disable_title: "أكّد هويتك لإيقاف قفل SAAD", qs_tile_label: "أكمل في SAAD", process_text_label: "في SAAD" },
    "values-en": { language: "Interface language", system: "Automatic (device language)",
      shortcut_library: "My library", shortcut_import_local: "Open a book from device",
      shortcut_continue_reading: "Continue reading", shortcut_continue_listening: "Continue listening",
      general_channel: "SAAD notifications",
      podcast_channel: "Podcast playback", podcast_rewind_15: "Rewind 15 seconds", podcast_forward_15: "Forward 15 seconds", podcast_sleep_timer: "Sleep timer", podcast_audio_error: "Could not play audio right now", auto_root: "SAAD Podcasts", auto_continue: "Continue listening", auto_latest: "Latest episodes", auto_shows: "Shows", cast_connecting: "Connecting…", cast_connected: "Connected", cast_needs_internet: "Casting needs an internet connection", downloads_channel: "Background downloads", reminders_channel: "Daily reading reminder", download_done: "Download complete", download_pause: "Pause", download_cancel: "Cancel", reminder_title: "Your daily reading", reminder_text: "Time for your daily reading", reminder_text_book: "Time for your daily reading — continue %1$s", reminder_continue: "Continue reading", reminder_snooze: "Snooze 30 minutes", auto_downloaded: "Downloaded offline" , widget_reading_name: "Continue reading", widget_podcast_name: "Podcast player", widget_stats_name: "My SAAD stats", widget_stats_title: "My stats today", widget_streak: "day streak", widget_continue: "Continue", widget_reading_empty: "Start your reading journey in SAAD", widget_podcast_empty: "Choose a podcast episode", widget_lbl_reading: "Reading", widget_lbl_podcast: "Audio", widget_lbl_pages: "Pages", widget_play: "Play", widget_pause: "Pause", widget_cfg_title: "Widget settings", widget_cfg_glass: "Glass style", widget_cfg_clear: "Clear", widget_cfg_frosted: "Frosted", widget_cfg_solid: "Crisp", widget_cfg_cover: "Cover image", widget_cfg_artwork_bg: "Artwork background", widget_cfg_show: "Show", widget_cfg_hide: "Hide", widget_cfg_reading_mode: "Reading layout (large)", widget_cfg_list: "Book list", widget_cfg_single: "Single book", widget_cfg_stats_focus: "Focus", widget_cfg_today: "Today", widget_cfg_streak: "Streak", widget_cfg_podcast_controls: "Playback controls", widget_cfg_save: "Save", widget_cfg_cancel: "Cancel", widget_best_streak: "Best", widget_min: "m", widget_last7: "Last 7 days", widget_sample_title: "Continue reading", widget_sample_subtitle: "Live preview", lock_title: "Locked with biometrics", lock_subtitle: "Tap the icon to unlock", lock_retry: "Verification did not complete — tap the icon to try again", lock_unlock: "Unlock", lock_cancel: "Cancel", lock_enable_title: "Confirm to enable SAAD lock", lock_disable_title: "Confirm to disable SAAD lock", qs_tile_label: "Continue in SAAD", process_text_label: "In SAAD" },
    "values-tr": { language: "Arayüz dili", system: "Otomatik (cihaz dili)",
      shortcut_library: "Kütüphanem", shortcut_import_local: "Cihazdan kitap aç",
      shortcut_continue_reading: "Okumaya devam et", shortcut_continue_listening: "Dinlemeye devam et",
      general_channel: "SAAD bildirimleri",
      podcast_channel: "Podcast oynatma", podcast_rewind_15: "15 saniye geri sar", podcast_forward_15: "15 saniye ileri sar", podcast_sleep_timer: "Uyku zamanlayıcısı", podcast_audio_error: "Ses şu anda oynatılamadı", auto_root: "SAAD Podcast", auto_continue: "Dinlemeye devam et", auto_latest: "Son bölümler", auto_shows: "Programlar", cast_connecting: "Bağlanıyor…", cast_connected: "Bağlı", cast_needs_internet: "Yayın internet gerektirir", downloads_channel: "Arka planda indirmeler", reminders_channel: "Günlük okuma hatırlatması", download_done: "İndirme tamamlandı", download_pause: "Duraklat", download_cancel: "İptal", reminder_title: "Günlük okuman", reminder_text: "Günlük okuma zamanı", reminder_text_book: "Günlük okuma zamanı — %1$s okumaya devam et", reminder_continue: "Okumaya devam et", reminder_snooze: "30 dakika ertele", auto_downloaded: "Çevrimdışı indirilenler" , widget_reading_name: "Okumaya devam et", widget_podcast_name: "Podcast oynatıcı", widget_stats_name: "SAAD istatistiklerim", widget_stats_title: "Bugünkü istatistiklerim", widget_streak: "gün üst üste", widget_continue: "Devam et", widget_reading_empty: "SAAD okuma yolculuğuna başla", widget_podcast_empty: "Bir podcast bölümü seç", widget_lbl_reading: "Okuma", widget_lbl_podcast: "Ses", widget_lbl_pages: "Sayfa", widget_play: "Oynat", widget_pause: "Duraklat", widget_cfg_title: "Widget ayarları", widget_cfg_glass: "Cam görünümü", widget_cfg_clear: "Şeffaf", widget_cfg_frosted: "Buzlu", widget_cfg_solid: "Dolgun", widget_cfg_cover: "Kapak görseli", widget_cfg_artwork_bg: "Kapak arka planı", widget_cfg_show: "Göster", widget_cfg_hide: "Gizle", widget_cfg_reading_mode: "Okuma düzeni (büyük)", widget_cfg_list: "Kitap listesi", widget_cfg_single: "Tek kitap", widget_cfg_stats_focus: "Odak", widget_cfg_today: "Bugün", widget_cfg_streak: "Seri", widget_cfg_podcast_controls: "Oynatma düğmeleri", widget_cfg_save: "Kaydet", widget_cfg_cancel: "İptal", widget_best_streak: "En iyi", widget_min: "dk", widget_last7: "Son 7 gün", widget_sample_title: "Okumaya devam et", widget_sample_subtitle: "Canlı önizleme", lock_title: "Biyometri ile kilitli", lock_subtitle: "Açmak için simgeye dokunun", lock_retry: "Doğrulama tamamlanmadı — yeniden denemek için simgeye dokunun", lock_unlock: "Kilidi aç", lock_cancel: "Vazgeç", lock_enable_title: "SAAD kilidini açmak için onaylayın", lock_disable_title: "SAAD kilidini kapatmak için onaylayın", qs_tile_label: "SAAD'da devam et", process_text_label: "SAAD'da" }
  };
  for (const stale of ["values-es", "values-fr", "values-zh-rCN"]) {
    fs.rmSync(path.join(RES_DIR, stale), { recursive: true, force: true });
  }
  for (const [dir, strings] of Object.entries(localeStrings)) {
    const d = path.join(RES_DIR, dir);
    ensureDir(d);
    const esc = (v) => v.replace(/&/g, "&amp;").replace(/'/g, "\\'");
    const file = path.join(d, "strings.xml");
    // merge, never wipe Capacitor strings (package_name, custom_url_scheme…)
    let xml = fs.existsSync(file) ? fs.readFileSync(file, "utf8")
      : `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n</resources>\n`;
    const entries = {
      app_name: "SAAD", title_activity_main: "SAAD",
      saad_interface_language: strings.language, saad_language_system: strings.system,
      shortcut_library: strings.shortcut_library, shortcut_import_local: strings.shortcut_import_local,
      shortcut_continue_reading: strings.shortcut_continue_reading,
      shortcut_continue_listening: strings.shortcut_continue_listening,
      saad_general_channel: strings.general_channel,
      saad_podcast_channel: strings.podcast_channel,
      saad_podcast_rewind_15: strings.podcast_rewind_15,
      saad_podcast_forward_15: strings.podcast_forward_15,
      saad_podcast_sleep_timer: strings.podcast_sleep_timer,
      saad_podcast_audio_error: strings.podcast_audio_error,
      saad_auto_root: strings.auto_root, saad_auto_continue: strings.auto_continue,
      saad_auto_latest: strings.auto_latest, saad_auto_shows: strings.auto_shows,
      saad_cast_connecting: strings.cast_connecting, saad_cast_connected: strings.cast_connected,
      saad_cast_needs_internet: strings.cast_needs_internet,
      saad_downloads_channel: strings.downloads_channel,
      saad_reminders_channel: strings.reminders_channel,
      saad_download_done: strings.download_done,
      saad_download_pause: strings.download_pause,
      saad_download_cancel: strings.download_cancel,
      saad_reminder_title: strings.reminder_title,
      saad_reminder_text: strings.reminder_text,
      saad_reminder_text_book: strings.reminder_text_book,
      saad_reminder_continue: strings.reminder_continue,
      saad_reminder_snooze: strings.reminder_snooze,
      saad_auto_downloaded: strings.auto_downloaded,
      saad_widget_reading_name: strings.widget_reading_name,
      saad_widget_podcast_name: strings.widget_podcast_name,
      saad_widget_stats_name: strings.widget_stats_name,
      saad_widget_stats_title: strings.widget_stats_title,
      saad_widget_streak: strings.widget_streak,
      saad_widget_continue: strings.widget_continue,
      saad_widget_reading_empty: strings.widget_reading_empty,
      saad_widget_podcast_empty: strings.widget_podcast_empty,
      saad_widget_lbl_reading: strings.widget_lbl_reading,
      saad_widget_lbl_podcast: strings.widget_lbl_podcast,
      saad_widget_lbl_pages: strings.widget_lbl_pages,
      saad_widget_play: strings.widget_play,
      saad_widget_pause: strings.widget_pause,
      saad_widget_cfg_title: strings.widget_cfg_title,
      saad_widget_cfg_glass: strings.widget_cfg_glass,
      saad_widget_cfg_clear: strings.widget_cfg_clear,
      saad_widget_cfg_frosted: strings.widget_cfg_frosted,
      saad_widget_cfg_solid: strings.widget_cfg_solid,
      saad_widget_cfg_cover: strings.widget_cfg_cover,
      saad_widget_cfg_artwork_bg: strings.widget_cfg_artwork_bg,
      saad_widget_cfg_show: strings.widget_cfg_show,
      saad_widget_cfg_hide: strings.widget_cfg_hide,
      saad_widget_cfg_reading_mode: strings.widget_cfg_reading_mode,
      saad_widget_cfg_list: strings.widget_cfg_list,
      saad_widget_cfg_single: strings.widget_cfg_single,
      saad_widget_cfg_stats_focus: strings.widget_cfg_stats_focus,
      saad_widget_cfg_today: strings.widget_cfg_today,
      saad_widget_cfg_streak: strings.widget_cfg_streak,
      saad_widget_cfg_podcast_controls: strings.widget_cfg_podcast_controls,
      saad_widget_cfg_save: strings.widget_cfg_save,
      saad_widget_cfg_cancel: strings.widget_cfg_cancel,
      saad_widget_best_streak: strings.widget_best_streak,
      saad_widget_min: strings.widget_min,
      saad_widget_last7: strings.widget_last7,
      saad_widget_sample_title: strings.widget_sample_title,
      saad_widget_sample_subtitle: strings.widget_sample_subtitle,
      saad_lock_title: strings.lock_title, saad_lock_subtitle: strings.lock_subtitle, saad_lock_retry: strings.lock_retry,
      saad_lock_unlock: strings.lock_unlock, saad_lock_cancel: strings.lock_cancel,
      saad_lock_enable_title: strings.lock_enable_title,
      saad_lock_disable_title: strings.lock_disable_title,
      saad_qs_tile_label: strings.qs_tile_label,
      saad_process_text_label: strings.process_text_label
    };
    for (const [key, value] of Object.entries(entries)) {
      const re = new RegExp(`(<string name="${key}">)[^<]*(</string>)`);
      if (re.test(xml)) xml = xml.replace(re, `$1${esc(value)}$2`);
      else xml = xml.replace("</resources>", `    <string name="${key}">${esc(value)}</string>\n</resources>`);
    }
    fs.writeFileSync(file, xml, "utf8");
  }

  const stylesPath = path.join(valuesDir, "styles.xml");
  if (fs.existsSync(stylesPath)) {
    let styles = fs.readFileSync(stylesPath, "utf8");
    if (!styles.includes("android:statusBarColor")) {
      styles = styles.replace(
        /(<style\s+name="AppTheme\.NoActionBar"[^>]*>)/,
        `$1\n        <item name="android:statusBarColor">@android:color/transparent</item>\n        <item name="android:windowBackground">#FBF3EC</item>`
      );
      fs.writeFileSync(stylesPath, styles, "utf8");
    }
  }

  // Task 2/12 SplashScreen API theme (light warm paper / dark warm)
  const splashStyle = (bg) => `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.Saad.Starting" parent="Theme.SplashScreen">
        <item name="windowSplashScreenBackground">${bg}</item>
        <item name="windowSplashScreenAnimatedIcon">@mipmap/ic_launcher_foreground</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>
    </style>
</resources>
`;
  fs.writeFileSync(path.join(valuesDir, "styles_splash.xml"), splashStyle("#FBF3EC"), "utf8");
  const nightDir = path.join(RES_DIR, "values-night");
  ensureDir(nightDir);
  fs.writeFileSync(path.join(nightDir, "styles_splash.xml"), splashStyle("#140E10"), "utf8");
  fs.writeFileSync(path.join(nightDir, "styles.xml"), `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme.NoActionBar" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="windowActionBar">false</item>
        <item name="windowNoTitle">true</item>
        <item name="android:statusBarColor">@android:color/transparent</item>
        <item name="android:windowBackground">#140E10</item>
    </style>
</resources>
`, "utf8");

  console.log("[SAAD Android] Configured colors.xml, styles.xml, and notification/media vector icons.");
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

  // Every permission a shipped feature needs, declared so it appears in
  // Android Settings > Apps > SAAD > Permissions. Runtime (dangerous)
  // ones are requested only when the user invokes the feature:
  // RECORD_AUDIO = voice search, ACCESS_*_LOCATION = one-tap address
  // coordinates, POST_NOTIFICATIONS = new-book/episode notifications.
  // File/photo/audio import uses the system picker (SAF) and offline
  // downloads use app-private storage, so no storage/media permission.
  const requiredPermissions = [
    "android.permission.INTERNET",
    "android.permission.ACCESS_NETWORK_STATE",
    "android.permission.WAKE_LOCK",
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
    "android.permission.FOREGROUND_SERVICE_DATA_SYNC",
    "android.permission.POST_NOTIFICATIONS",
    "android.permission.USE_BIOMETRIC",
    "android.permission.VIBRATE",
    "android.permission.RECORD_AUDIO",
    "android.permission.MODIFY_AUDIO_SETTINGS",
    "android.permission.ACCESS_COARSE_LOCATION",
    "android.permission.ACCESS_FINE_LOCATION",
    "android.permission.DETECT_SCREEN_RECORDING"
  ];

  const missingPerms = requiredPermissions.filter((p) => !xml.includes(`android:name="${p}"`));
  if (missingPerms.length > 0) {
    const permBlock = missingPerms
      .map((p) => `    <uses-permission android:name="${p}" />`)
      .join("\n");
    xml = xml.replace(/<application\b/, `${permBlock}\n\n    <application`);
  }

  // Optional hardware: never filter out devices without a microphone/GPS.
  for (const feature of ["android.hardware.microphone", "android.hardware.location.gps"]) {
    if (!xml.includes(`android:name="${feature}"`)) {
      xml = xml.replace(/<application\b/,
        `    <uses-feature android:name="${feature}" android:required="false" />\n\n    <application`);
    }
  }
  // Android 11+ package visibility for the speech recognition service.
  if (!xml.includes("android.speech.RecognitionService")) {
    xml = xml.replace(/<application\b/,
      `    <queries>\n        <intent>\n            <action android:name="android.speech.RecognitionService" />\n        </intent>\n    </queries>\n\n    <application`);
  }

  if (!xml.includes('android:supportsRtl="true"')) {
    xml = xml.replace(/<application\b/, `<application android:supportsRtl="true"`);
  }
  // دعم الاستنساخ (Dual Apps / Dual Messenger / Secure Folder / ملف العمل):
  // لا هوية مشتركة ولا ارتباط مهمة يمنع نسخة ثانية مستقلة البيانات والحساب.
  xml = xml.replace(/\s*android:sharedUserId="[^"]*"/g, "");
  xml = xml.replace(/\s*android:taskAffinity="[^"]*"/g, "");
  xml = xml.replace(/android:launchMode="singleInstance"/g, 'android:launchMode="singleTop"');
  // اسم التطبيق SAAD فقط في المشغّل والإشعارات والنظام.
  if (/android:label="[^"]*"/.test(xml)) {
    xml = xml.replace(/android:label="[^"]*"/, 'android:label="@string/app_name"');
  } else {
    xml = xml.replace(/<application\b/, `<application android:label="@string/app_name"`);
  }
  if (!xml.includes("com.safaqatkitabiya.saad.CLONE_SUPPORTED")) {
    xml = xml.replace("</application>", `        <meta-data android:name="com.safaqatkitabiya.saad.CLONE_SUPPORTED" android:value="true" />\n    </application>`);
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
    const channelMeta = `        <meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="saad_general_updates" />\n`;
    xml = xml.replace("</application>", `${fcmMeta}${channelMeta}    </application>`);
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

  if (!xml.includes("SaadMediaSessionService")) {
    const media3ServiceXml = `
        <service
            android:name="com.safaqatkitabiya.saad.media.SaadMediaSessionService"
            android:enabled="true"
            android:exported="true"
            android:foregroundServiceType="mediaPlayback">
            <intent-filter>
                <action android:name="androidx.media3.session.MediaSessionService" />
                <action android:name="androidx.media3.session.MediaLibraryService" />
            </intent-filter>
        </service>
`;
    xml = xml.replace("</application>", `${media3ServiceXml}    </application>`);
  }

  if (!xml.includes("SaadContinueReadingWidgetProvider")) {
    const widgetsXml = `
        <receiver android:name="com.safaqatkitabiya.saad.widgets.SaadContinueReadingWidgetProvider" android:exported="false" android:label="@string/saad_widget_reading_name">
            <intent-filter><action android:name="android.appwidget.action.APPWIDGET_UPDATE" /></intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/widget_continue_reading_info" />
        </receiver>
        <receiver android:name="com.safaqatkitabiya.saad.widgets.SaadPodcastWidgetProvider" android:exported="false" android:label="@string/saad_widget_podcast_name">
            <intent-filter><action android:name="android.appwidget.action.APPWIDGET_UPDATE" /></intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/widget_podcast_info" />
        </receiver>
        <receiver android:name="com.safaqatkitabiya.saad.widgets.SaadStatsWidgetProvider" android:exported="false" android:label="@string/saad_widget_stats_name">
            <intent-filter><action android:name="android.appwidget.action.APPWIDGET_UPDATE" /></intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/widget_stats_info" />
        </receiver>
        <receiver android:name="com.safaqatkitabiya.saad.widgets.SaadWidgetActionReceiver" android:exported="false">
            <intent-filter>
                <action android:name="com.safaqatkitabiya.saad.WIDGET_REWIND_15" />
                <action android:name="com.safaqatkitabiya.saad.WIDGET_TOGGLE_PLAY" />
                <action android:name="com.safaqatkitabiya.saad.WIDGET_FORWARD_15" />
            </intent-filter>
        </receiver>
`;
    xml = xml.replace("</application>", `${widgetsXml}    </application>`);
  }

  if (!xml.includes("SaadWidgetConfigActivity")) {
    const widgetConfigXml = `
        <activity
            android:name="com.safaqatkitabiya.saad.widgets.SaadWidgetConfigActivity"
            android:exported="true"
            android:excludeFromRecents="true"
            android:taskAffinity=""
            android:theme="@style/Theme.Saad.WidgetConfig"
            android:label="@string/saad_widget_cfg_title">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_CONFIGURE" />
            </intent-filter>
        </activity>
`;
    xml = xml.replace("</application>", `${widgetConfigXml}    </application>`);
  }

    if (!xml.includes("com.google.android.gms.car.application")) {
      xml = xml.replace("</application>",
        `        <meta-data android:name="com.google.android.gms.car.application" android:resource="@xml/automotive_app_desc" />\n        <meta-data android:name="com.google.android.gms.cast.framework.OPTIONS_PROVIDER_CLASS_NAME" android:value="com.safaqatkitabiya.saad.media.SaadCastOptionsProvider" />\n    </application>`);
    }
    // upgrade already-patched manifests from Task 7 with the library action
    if (!xml.includes("androidx.media3.session.MediaLibraryService")) {
      xml = xml.replace('<action android:name="androidx.media3.session.MediaSessionService" />',
        '<action android:name="androidx.media3.session.MediaSessionService" />\n                <action android:name="androidx.media3.session.MediaLibraryService" />');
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


  // Android per-app language: locales_config + AppCompat auto-store service
  if (!xml.includes("android:localeConfig")) {
    xml = xml.replace(/<application\b/, `<application android:localeConfig="@xml/locales_config"`);
  }
  if (!xml.includes("AppLocalesMetadataHolderService")) {
    const localesService = `
        <service
            android:name="androidx.appcompat.app.AppLocalesMetadataHolderService"
            android:enabled="false"
            android:exported="false">
            <meta-data
                android:name="autoStoreLocales"
                android:value="true" />
        </service>
`;
    xml = xml.replace("</application>", `${localesService}    </application>`);
  }
  // recreate-free locale switching in the WebView activity
  xml = xml.replace(/android:configChanges="([^"]*)"/, (m, v) => {
    const parts = new Set(v.split("|").map((x) => x.trim()).filter(Boolean));
    parts.add("locale");
    parts.add("layoutDirection");
    parts.add("uiMode");
    for (const c of ["orientation","keyboardHidden","keyboard","screenSize",
      "smallestScreenSize","fontScale","screenLayout","density"]) parts.add(c);
    return `android:configChanges="${[...parts].join("|")}"`;
  });

  if (!xml.includes("enableOnBackInvokedCallback")) {
    xml = xml.replace(/<application\b/, `<application android:enableOnBackInvokedCallback="true"`);
  }
  // Capacitor's launcher activity theme is AppTheme.NoActionBarLaunch.
  // It MUST become Theme.Saad.Starting (parent Theme.SplashScreen with
  // postSplashScreenTheme=@style/AppTheme.NoActionBar): installSplashScreen()
  // on a non-splash AppCompat theme switches the activity to a non-AppCompat
  // theme and BridgeActivity (AppCompatActivity) dies on launch.
  xml = xml.replace(/android:theme="@style\/AppTheme\.NoActionBar(?:Launch)?"/g, 'android:theme="@style/Theme.Saad.Starting"');
  if (!xml.includes('android:theme="@style/Theme.Saad.Starting"')) {
    console.warn("[SAAD Android] WARNING: launcher activity splash theme not applied");
  }
  if (!xml.includes("resizeableActivity")) {
    xml = xml.replace(/(<activity[^>]*android:name="[^"]*MainActivity")/, '$1 android:resizeableActivity="true"');
  }
  // Task 5: FileProvider (local_books/share only), singleTask, octet-stream
  // book fallback, and no text/plain Share Target (SAAD must not appear for
  // ordinary text shares; VIEW of .txt files stays as before).
  if (!xml.includes(".fileprovider")) {
    xml = xml.replace("</application>", `        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/file_paths" />
        </provider>
    </application>`);
  }
  xml = xml.replace(/android:launchMode="(?:singleTop|singleInstance)"/, 'android:launchMode="singleTask"');
  if (!xml.includes("SAAD_TASK05_GATEWAYS")) {
    const gatewayFilters = `
            <!-- SAAD_TASK05_GATEWAYS: Telegram/file managers sending books as octet-stream -->
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="content" />
                <data android:scheme="file" />
                <data android:mimeType="application/octet-stream" />
                <data android:pathPattern=".*\\.epub" />
                <data android:pathPattern=".*\\.pdf" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="application/octet-stream" />
            </intent-filter>
`;
    xml = xml.replace("</activity>", `${gatewayFilters}        </activity>`);
  }
  // Task 6: static shortcuts meta-data on MainActivity
  if (!xml.includes("android.app.shortcuts")) {
    xml = xml.replace("</activity>",
      '            <meta-data android:name="android.app.shortcuts" android:resource="@xml/shortcuts" />\n        </activity>');
  }
  // Strip text/plain only inside the MainActivity SEND filter (never cross </intent-filter> into ProcessTextAlias)
  xml = xml.replace(/(<intent-filter>[\s\S]*?<action android:name="android\.intent\.action\.SEND" \/>(?:(?!<\/intent-filter>)[\s\S])*?)\s*<data android:mimeType="text\/plain" \/>/, "$1");

  // Task 9: WorkManager foreground dataSync service + action receivers.
  // SCHEDULE_EXACT_ALARM / USE_EXACT_ALARM are stripped if ever present
  // (Google Play policy); reminders/downloads run on WorkManager only.
  xml = xml.replace(/\s*<uses-permission android:name="android\.permission\.(?:SCHEDULE_EXACT_ALARM|USE_EXACT_ALARM)"[^>]*\/>/g, "");
  if (!xml.includes("xmlns:tools")) {
    xml = xml.replace(/<manifest\b/, '<manifest xmlns:tools="http://schemas.android.com/tools"');
  }
  if (!xml.includes("SystemForegroundService")) {
    xml = xml.replace("</application>", `        <service
            android:name="androidx.work.impl.foreground.SystemForegroundService"
            android:foregroundServiceType="dataSync"
            tools:node="merge" />
    </application>`);
  }
  if (!xml.includes("SaadDownloadActionReceiver")) {
    xml = xml.replace("</application>", `        <receiver
            android:name="com.safaqatkitabiya.saad.downloads.SaadDownloadActionReceiver"
            android:enabled="true"
            android:exported="false" />
        <receiver
            android:name="com.safaqatkitabiya.saad.reminders.SaadReminderActionReceiver"
            android:enabled="true"
            android:exported="false" />
    </application>`);
  }
  // Task 12: Quick Settings tile + ACTION_PROCESS_TEXT alias (isolated
  // from MainActivity file/deep-link filters; alias can be disabled alone).
  if (!xml.includes("SaadQuickSettingsTileService")) {
    xml = xml.replace("</application>", `        <service
            android:name="com.safaqatkitabiya.saad.system.SaadQuickSettingsTileService"
            android:label="@string/saad_qs_tile_label"
            android:icon="@drawable/ic_qs_saad_tile"
            android:permission="android.permission.BIND_QUICK_SETTINGS_TILE"
            android:exported="true">
            <intent-filter>
                <action android:name="android.service.quicksettings.action.QS_TILE" />
            </intent-filter>
            <meta-data android:name="android.service.quicksettings.ACTIVE_TILE" android:value="true" />
        </service>
        <activity-alias
            android:name="com.safaqatkitabiya.saad.ProcessTextAlias"
            android:targetActivity="com.safaqatkitabiya.saad.MainActivity"
            android:label="@string/saad_process_text_label"
            android:exported="true"
            android:enabled="true">
            <intent-filter>
                <action android:name="android.intent.action.PROCESS_TEXT" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>
        </activity-alias>
    </application>`);
  }
  if (!xml.includes("QS_TILE_PREFERENCES")) {
    xml = xml.replace("</activity>", `            <intent-filter>
                <action android:name="android.service.quicksettings.action.QS_TILE_PREFERENCES" />
                <category android:name="android.intent.category.DEFAULT" />
            </intent-filter>
        </activity>`);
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
    `implementation "androidx.appcompat:appcompat:1.7.0"`,
    `implementation "androidx.core:core:1.13.1"`,
    `implementation "androidx.biometric:biometric:1.1.0"`,
    `implementation "androidx.core:core-splashscreen:1.0.1"`,
    `implementation "androidx.media:media:1.7.0"`,
    `implementation "androidx.media3:media3-exoplayer:1.8.0"`,
    `implementation "androidx.media3:media3-session:1.8.0"`,
    `implementation "androidx.media3:media3-common:1.8.0"`,
    `implementation "androidx.mediarouter:mediarouter:1.7.0"`,
    `implementation "androidx.work:work-runtime:2.10.0"`,
    `implementation "com.google.android.gms:play-services-cast-framework:22.0.0"`,
    `implementation "com.google.android.gms:play-services-cast:22.0.0"`,
    `implementation "com.google.android.gms:play-services-base:18.5.0"`,
    `implementation "com.google.android.gms:play-services-auth:21.3.0"`,
    `implementation "androidx.credentials:credentials:1.5.0"`,
    `implementation "androidx.credentials:credentials-play-services-auth:1.5.0"`,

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

  // --- Production size (release): dead-weight only, zero visual/feature loss ---
  // Strip +75 hidden library languages; approved scope ar/en/tr.
  if (!gradle.includes("resourceConfigurations")) {
    gradle = gradle.replace(/(defaultConfig\s*\{)/,
      `$1\n        resourceConfigurations += ["ar", "en", "tr"]\n        ndk { abiFilters 'arm64-v8a' }`);
  }
  // R8 + resource shrinking on release (ProGuard keeps below protect plugins).
  if (/minifyEnabled\s+false/.test(gradle)) {
    gradle = gradle.replace(/minifyEnabled\s+false/,
      "minifyEnabled true\n            shrinkResources true\n            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'");
  } else if (!gradle.includes("shrinkResources")) {
    gradle = gradle.replace(/(buildTypes\s*\{[\s\S]*?release\s*\{)/,
      `$1\n            minifyEnabled true\n            shrinkResources true\n            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'`);
  }
  if (!gradle.includes("META-INF/LICENSE")) {
    gradle = gradle.replace(/(android\s*\{)/,
      `$1\n    packaging { resources { excludes += ['META-INF/LICENSE*', 'META-INF/NOTICE*', 'META-INF/*.kotlin_module', 'DebugProbesKt.bin'] } }`);
  }
  fs.writeFileSync(path.join(APP_DIR, "proguard-rules.pro"), [
    "# SAAD release keeps — plugins are reached reflectively from the WebView.",
    "-keep class com.safaqatkitabiya.saad.** { *; }",
    "-keep class **.SaadNative* { *; }",
    "-keep class com.safaqatkitabiya.saad.media.SaadMediaSessionService { *; }",
    "-keep class com.safaqatkitabiya.saad.widgets.** { *; }",
    "-keep class com.safaqatkitabiya.saad.security.** { *; }",
    "-keep class com.safaqatkitabiya.saad.system.** { *; }",
    "-keep class androidx.media3.** { *; }",
    "-keep class com.safaqatkitabiya.saad.media.SaadCast { *; }",
    "-keep class com.safaqatkitabiya.saad.media.SaadCastOptionsProvider { *; }",
    "-keep class androidx.mediarouter.** { *; }",
    "-dontwarn androidx.mediarouter.**",
    "-dontwarn androidx.media3.**",
    "-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }",
    "-keepclassmembers class * { @com.getcapacitor.annotation.PluginMethod <methods>; }",
    "-keep class androidx.core.content.FileProvider { *; }",
    "-keep class com.safaqatkitabiya.saad.downloads.** { *; }",
    "-keep class com.safaqatkitabiya.saad.reminders.** { *; }",
    "-keep class androidx.work.** { *; }",
    "-dontwarn androidx.work.**",
    "-keep class androidx.core.content.pm.ShortcutManagerCompat { *; }",
    "-keep class androidx.core.content.pm.ShortcutInfoCompat { *; }",
    "-keep class androidx.core.graphics.drawable.IconCompat { *; }",
    "-keep class com.getcapacitor.** { *; }",
    "-keep interface com.getcapacitor.** { *; }",
    "-keepclassmembers class * { @android.webkit.JavascriptInterface <methods>; }",
    "-keep class com.google.firebase.** { *; }",
    "-keep class com.google.android.gms.** { *; }",
    "-keep class com.google.android.gms.auth.api.identity.** { *; }",
    "-keep class com.google.android.play.** { *; }",
    "-dontwarn com.google.firebase.**",
    "-dontwarn com.google.android.gms.**",
    "# مزود Facebook Auth الاختياري غير مستخدم في تطبيق ص",
    "-dontwarn com.facebook.**",
    "-keepattributes Signature, InnerClasses, EnclosingMethod, *Annotation*",
    ""
  ].join("\n"), "utf8");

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
  // أيقونة تكيفية: خلفية كريمية بيضاء لا حمراء، مهما ولّد capacitor-assets قبلنا
  const anydpi = path.join(res, "mipmap-anydpi-v26");
  fs.mkdirSync(anydpi, { recursive: true });
  const adaptive = '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n  <background android:drawable="@color/ic_launcher_background"/>\n  <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n</adaptive-icon>\n';
  fs.writeFileSync(path.join(anydpi, "ic_launcher.xml"), adaptive, "utf8");
  fs.writeFileSync(path.join(anydpi, "ic_launcher_round.xml"), adaptive, "utf8");
  console.log("[SAAD Android] Natural SAAD launcher icons written for all densities.");
}

function main() {
  if (!fs.existsSync(ANDROID_DIR)) {
    throw new Error("android/ directory does not exist. Run 'npx cap add android' first.");
  }

  writeSaadMediaService();
  writeSaadMediaSessionService();
  writeSaadCast();
  writeSaadDownloadsAndReminders();
  writeSaadWidgets();
  writeSaadSecurity();
  writeSaadSystemTouches();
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
