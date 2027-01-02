package app.strawverse.android;

import android.app.Activity;
import com.getcapacitor.JSObject;
import android.app.AlertDialog;
import android.app.Dialog;
import android.app.PictureInPictureParams;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.util.Rational;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.view.Window;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.view.Gravity;
import android.view.GestureDetector;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.Player;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.Tracks;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.VideoSize;
import java.util.Collections;
import java.util.Comparator;
import java.net.URLEncoder;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.ResolvingDataSource;
import androidx.media3.datasource.cronet.CronetDataSource;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.session.MediaSession;
import androidx.media3.ui.PlayerView;

import org.json.JSONArray;
import org.json.JSONObject;
import org.chromium.net.CronetEngine;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

public class PlayerActivity extends Activity {

    private PlayerView playerView;
    private Player player;
    private WatchTogetherPlayer wt; // Watch Together: the room's chat, mic and sync in this player
    private ExoPlayer rawPlayer;
    private volatile boolean isTerminated = false;

    private boolean isActivityDead() {
        return isTerminated || isFinishing() || isDestroyed();
    }

    private FrameLayout rootLayout;
    private LinearLayout topBar;
    private TextView titleTextView;

    private TextView hudTextView;
    private final Handler hudHandler = new Handler(Looper.getMainLooper());
    private final Runnable hudRunnable = new Runnable() {
        @Override
        public void run() {
            hudTextView.setVisibility(View.GONE);
        }
    };

    private android.widget.ImageButton skipButton;
    private LinearLayout loadingLayout;
    private ProgressBar loadingSpinner;
    private TextView loadingTextView;

    // Gesture variables
    private GestureDetector gestureDetector;
    private float startX = 0f;
    private float startY = 0f;
    private float startVal = 0f;
    private boolean isLeft = false;
    private boolean isDragging = false;       // vertical drag (volume/brightness)
    private boolean isHorizontalDrag = false; // horizontal drag (seek)
    private long seekStartPositionMs = 0;
    private int accumulatedSeekSecs = 0;
    private static final int TOUCH_SLOP = 30; // Min drag pixels to initiate gesture

    // Dynamic player states
    private String animeTitle = "Anime Stream";
    private String currentVideoUrl;
    private JSONArray rawSubtitlesArray = new JSONArray();
    private JSONArray subtitlesArray = new JSONArray();
    private JSONArray sourcesArray = new JSONArray();
    private JSONArray skipTimesArray = new JSONArray();
    private int currentSourceIndex = 0;
    private int selectedSubtitleIndex = -1; // -1 means disabled/off by default
    private String preferredSubtitleLang = "english";
    private List<String> preferredSubtitleLanguagesList = new ArrayList<>(java.util.Collections.singletonList("English"));
    private boolean preferredSubtitleLanguagesExplicitlyLoaded = false;
    private String preferredQuality = "highest";

    // History tracking fields
    private String mediaType = "Anime";
    private String animeId = "";
    private double episodeNumber = 0.0;
    private String provider = "";
    private String imageUrl = "";
    private String malid = "";
    private long lastReportTimeMs = 0;
    private boolean autoSkipIntro = false;
    private boolean autoPlayNextEpisode = true;
    private float savedSpeed = 1.0f;

    private int subTextColor = Color.WHITE;
    private int subBorderColor = Color.BLACK;
    private int subBgColor = Color.TRANSPARENT;
    private float subFontSizeSp = 20f;
    private long subtitleDelayMs = 0L;
    private MediaSession mediaSession;

    public static class ParsedCue {
        public final long startMs;
        public final long endMs;
        public final CharSequence text;

        public ParsedCue(long startMs, long endMs, CharSequence text) {
            this.startMs = startMs;
            this.endMs = endMs;
            this.text = text;
        }
    }

    private long playStartMs = 0L;
    private double accumulatedPlaySecs = 0.0;
    private List<ParsedCue> customCuesList = null;
    private final Handler customCueHandler = new Handler(Looper.getMainLooper());
    private final Runnable customCueRunnable = new Runnable() {
        @Override
        public void run() {
            if (isActivityDead() || player == null || playerView == null) return;
            updateCustomSubtitleCues();
            if (player.isPlaying()) {
                customCueHandler.postDelayed(this, 50);
            } else {
                customCueHandler.postDelayed(this, 250);
            }
        }
    };

    private void startCustomCueSync() {
        customCueHandler.removeCallbacks(customCueRunnable);
        customCueHandler.post(customCueRunnable);
    }

    private void stopCustomCueSync() {
        customCueHandler.removeCallbacks(customCueRunnable);
        customCuesList = null;
    }

    private void updateCustomSubtitleCues() {
        if (playerView == null || playerView.getSubtitleView() == null) return;
        if (selectedSubtitleIndex == -1 || customCuesList == null || customCuesList.isEmpty() || player == null) {
            if (selectedSubtitleIndex == -1) {
                playerView.getSubtitleView().setCues(java.util.Collections.emptyList());
            }
            return;
        }
        long currentPos = player.getCurrentPosition();
        long effectivePos = currentPos - subtitleDelayMs;
        List<androidx.media3.common.text.Cue> active = new ArrayList<>();
        for (ParsedCue cue : customCuesList) {
            if (cue.startMs <= effectivePos && effectivePos <= cue.endMs) {
                active.add(new androidx.media3.common.text.Cue.Builder().setText(cue.text).build());
            }
        }
        playerView.getSubtitleView().setCues(active);
    }

    private static long parseTimestamp(String timeStr) {
        if (timeStr == null) return -1;
        timeStr = timeStr.trim().replace(',', '.');
        String[] parts = timeStr.split(":");
        try {
            if (parts.length == 3) {
                long hours = Long.parseLong(parts[0].trim());
                long mins = Long.parseLong(parts[1].trim());
                double secs = Double.parseDouble(parts[2].trim());
                return (long) ((hours * 3600 + mins * 60 + secs) * 1000);
            } else if (parts.length == 2) {
                long mins = Long.parseLong(parts[0].trim());
                double secs = Double.parseDouble(parts[1].trim());
                return (long) ((mins * 60 + secs) * 1000);
            }
        } catch (Exception ignored) {}
        return -1;
    }

    private List<ParsedCue> parseSubtitleContent(String content) {
        List<ParsedCue> cues = new ArrayList<>();
        if (content == null || content.isEmpty()) return cues;

        String[] lines = content.replace("\r\n", "\n").replace("\r", "\n").split("\n");
        long currentStart = -1;
        long currentEnd = -1;
        StringBuilder currentText = new StringBuilder();

        for (String line : lines) {
            String trimmed = line.trim();
            if (trimmed.contains("-->")) {
                if (currentStart != -1 && currentEnd != -1 && currentText.length() > 0) {
                    String clean = currentText.toString().trim().replaceAll("<[^>]+>", "");
                    cues.add(new ParsedCue(currentStart, currentEnd, clean));
                    currentText.setLength(0);
                }
                String[] parts = trimmed.split("-->");
                if (parts.length == 2) {
                    String startStr = parts[0].trim().split("\\s+")[0];
                    String endStr = parts[1].trim().split("\\s+")[0];
                    currentStart = parseTimestamp(startStr);
                    currentEnd = parseTimestamp(endStr);
                }
            } else if (currentStart != -1 && currentEnd != -1) {
                if (trimmed.isEmpty()) {
                    if (currentText.length() > 0) {
                        String clean = currentText.toString().trim().replaceAll("<[^>]+>", "");
                        cues.add(new ParsedCue(currentStart, currentEnd, clean));
                        currentText.setLength(0);
                    }
                    currentStart = -1;
                    currentEnd = -1;
                } else {
                    if (!trimmed.matches("^\\d+$")) {
                        if (currentText.length() > 0) currentText.append("\n");
                        currentText.append(trimmed);
                    }
                }
            }
        }
        if (currentStart != -1 && currentEnd != -1 && currentText.length() > 0) {
            String clean = currentText.toString().trim().replaceAll("<[^>]+>", "");
            cues.add(new ParsedCue(currentStart, currentEnd, clean));
        }
        return cues;
    }

    private void loadSubtitleCues(final String subUrl) {
        if (subUrl == null || subUrl.isEmpty()) {
            stopCustomCueSync();
            return;
        }
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    String fullUrl = subUrl;
                    if (fullUrl.startsWith("/")) {
                        fullUrl = "http://127.0.0.1:9545" + fullUrl;
                    }
                    URL u = new URL(fullUrl);
                    HttpURLConnection conn = (HttpURLConnection) u.openConnection();
                    conn.setConnectTimeout(8000);
                    conn.setReadTimeout(8000);
                    if (conn.getResponseCode() == 200) {
                        BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
                        StringBuilder sb = new StringBuilder();
                        String line;
                        while ((line = reader.readLine()) != null) {
                            sb.append(line).append("\n");
                        }
                        reader.close();
                        final List<ParsedCue> cues = parseSubtitleContent(sb.toString());
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                if (isActivityDead()) return;
                                customCuesList = cues;
                                startCustomCueSync();
                            }
                        });
                    }
                } catch (Exception e) {
                    Log.e("PlayerActivity", "Error loading subtitle cues: " + e.getMessage());
                }
            }
        }).start();
    }

    private int parseColorHex(String hex, int defaultColor) {
        if (hex == null || hex.isEmpty() || "transparent".equalsIgnoreCase(hex) || "none".equalsIgnoreCase(hex)) {
            return Color.TRANSPARENT;
        }
        try {
            String str = hex.trim();
            if (!str.startsWith("#")) str = "#" + str;
            return Color.parseColor(str);
        } catch (Exception e) {
            return defaultColor;
        }
    }

    private void applySubtitleStyle() {
        if (playerView != null && playerView.getSubtitleView() != null) {
            try {
                playerView.getSubtitleView().setStyle(new androidx.media3.ui.CaptionStyleCompat(
                        subTextColor,
                        subBgColor,
                        Color.TRANSPARENT,
                        androidx.media3.ui.CaptionStyleCompat.EDGE_TYPE_OUTLINE,
                        subBorderColor,
                        null
                ));
                playerView.getSubtitleView().setFixedTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, subFontSizeSp);
            } catch (Exception ignored) {}
        }
    }
    private double lastProgressTimeSecs = -1;
    private boolean hasSeekedToProgress = false;
    private int season = 1;

    private String currentEpisodeId = "";
    private boolean downloaded = false;
    private String subdub = "sub";
    private JSONArray episodesListArray = new JSONArray();
    private ImageView prevButton;
    private ImageView nextButton;
    private JSONObject prevEpisode;
    private JSONObject nextEpisode;
    private HighlightsOverlayView highlightsOverlayView;

    // Cast to TV fields
    private ImageView btnCastIcon;
    private boolean isCastingToTv = false;
    private String castingDeviceName = null;
    private FrameLayout castOverlayLayout;
    private TextView castStatusTv;
    private TextView castTitleTv;
    private ImageView castPlayPauseBtn;
    private boolean isCastPlaying = false;
    private Map<String, String> currentHeaders = null;
    private final Handler castPollHandler = new Handler(Looper.getMainLooper());
    private Runnable castPollRunnable = null;

    // Timer for skip check
    private final Handler skipCheckHandler = new Handler(Looper.getMainLooper());
    private final Runnable skipCheckRunnable = new Runnable() {
        @Override
        public void run() {
            if (isActivityDead()) return;
            if (player != null && player.isPlaying()) {
                long currentSecs = player.getCurrentPosition() / 1000;
                checkSkipIntervals(currentSecs);
                setupSeekbarHighlights();

                if ((skipTimesArray == null || skipTimesArray.length() == 0) && malid != null && !malid.isEmpty()) {
                    long duration = player.getDuration();
                    if (duration > 0) {
                        fetchSkipTimesFromAniSkip(malid, episodeNumber, duration);
                    }
                }

                long now = System.currentTimeMillis();
                if (now - lastReportTimeMs >= 10000) {
                    lastReportTimeMs = now;
                    reportProgress();
                }
            }
            if (!isActivityDead()) {
                skipCheckHandler.postDelayed(this, 500);
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,
                WindowManager.LayoutParams.FLAG_FULLSCREEN);

        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        );

        // Read intent data
        Intent intent = getIntent();
        mediaType = intent.getStringExtra("type");
        animeId = intent.getStringExtra("animeId");
        if (animeId == null) animeId = "";
        currentEpisodeId = intent.getStringExtra("episodeId");
        if (currentEpisodeId == null) currentEpisodeId = "";
        if (mediaType != null && mediaType.equalsIgnoreCase("Movies")) {
            mediaType = "Movies";
        } else if ((currentEpisodeId != null && (currentEpisodeId.startsWith("tv:") || currentEpisodeId.startsWith("movie:")))
            || (animeId != null && (animeId.startsWith("tv:") || animeId.startsWith("movie:")))) {
            mediaType = "Movies";
        } else {
            mediaType = "Anime";
        }
        episodeNumber = intent.getDoubleExtra("episodeNumber", 0.0);
        season = Math.max(1, intent.getIntExtra("season", 1));
        if (episodeNumber <= 0 && "Movies".equalsIgnoreCase(mediaType)
            && currentEpisodeId != null && currentEpisodeId.startsWith("movie:")) {
            episodeNumber = 1.0;
        }
        downloaded = intent.getBooleanExtra("downloaded", false);
        subdub = intent.getStringExtra("subdub");
        if (subdub == null) subdub = "sub";
        provider = intent.getStringExtra("provider");
        if (provider == null) provider = "";
        imageUrl = intent.getStringExtra("image");
        if (imageUrl == null) imageUrl = "";
        malid = intent.getStringExtra("malid");
        if (malid == null) malid = "";
        final String baseAnimeTitle = intent.getStringExtra("animeTitle");
        animeTitle = baseAnimeTitle != null ? baseAnimeTitle : "Anime Stream";
        if (intent.hasExtra("autoSkipIntro")) {
            autoSkipIntro = intent.getBooleanExtra("autoSkipIntro", false);
        }
        if (intent.hasExtra("autoPlayNextEpisode")) {
            autoPlayNextEpisode = intent.getBooleanExtra("autoPlayNextEpisode", true);
        }
        if (intent.hasExtra("playerSpeed")) {
            double spd = intent.getDoubleExtra("playerSpeed", 1.0);
            if (spd <= 0) {
                spd = intent.getFloatExtra("playerSpeed", 1.0f);
            }
            if (spd > 0) {
                savedSpeed = (float) spd;
            }
        }
        if (intent.hasExtra("preferredSubtitleLanguages")) {
            String pSub = intent.getStringExtra("preferredSubtitleLanguages");
            if (pSub != null && !pSub.isEmpty()) {
                try {
                    JSONArray arr = new JSONArray(pSub);
                    preferredSubtitleLanguagesList.clear();
                    for (int i = 0; i < arr.length(); i++) {
                        String l = arr.optString(i, "").trim();
                        if (!l.isEmpty()) preferredSubtitleLanguagesList.add(l);
                    }
                    preferredSubtitleLanguagesExplicitlyLoaded = true;
                    if (!preferredSubtitleLanguagesList.isEmpty()) {
                        preferredSubtitleLang = preferredSubtitleLanguagesList.get(0);
                    } else {
                        preferredSubtitleLang = "off";
                    }
                } catch (Exception e) {
                    Log.e("PlayerActivity", "Error parsing preferredSubtitleLanguages from intent: " + e.getMessage());
                }
            }
        }

        String episodesListStr = intent.getStringExtra("episodesList");
        if (episodesListStr != null && !episodesListStr.isEmpty()) {
            try {
                episodesListArray = new JSONArray(episodesListStr);
            } catch (Exception e) {
                Log.e("PlayerActivity", "Failed to parse episodesList: " + e.getMessage());
            }
        }

        String currentEpTitle = "";
        if (episodesListArray != null && episodesListArray.length() > 0) {
            for (int i = 0; i < episodesListArray.length(); i++) {
                try {
                    JSONObject ep = episodesListArray.getJSONObject(i);
                    String epId = ep.optString("id", "");
                    if (!epId.isEmpty() && epId.equals(currentEpisodeId)) {
                        currentEpTitle = ep.optString("title", "");
                        break;
                    }
                    double epNum = ep.optDouble("number", -1.0);
                    if (Math.abs(epNum - episodeNumber) < 0.01) {
                        currentEpTitle = ep.optString("title", "");
                        break;
                    }
                } catch (Exception e) {}
            }
        }

        String displayTitle = "EP: " + formatEpisodeNumber(episodeNumber);
        if (!currentEpTitle.isEmpty()) {
            displayTitle = displayTitle + " | " + currentEpTitle;
        }

        // Programmatic Layout construction
        gestureDetector = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onDoubleTap(MotionEvent e) {
                if (player == null) return false;
                int width = getResources().getDisplayMetrics().widthPixels;
                float touchX = e.getX();
                long currentPos = player.getCurrentPosition();
                long duration = player.getDuration();
                long seekMs = 10000L;

                if (touchX < width / 2f) {
                    long targetMs = Math.max(0, currentPos - seekMs);
                    player.seekTo(targetMs);
                    showHudOverlay("-10s", R.drawable.ic_rewind);
                } else {
                    long targetMs = duration > 0 ? Math.min(duration, currentPos + seekMs) : currentPos + seekMs;
                    player.seekTo(targetMs);
                    showHudOverlay("+10s", R.drawable.ic_forward);
                }
                hudHandler.removeCallbacks(hudRunnable);
                hudHandler.postDelayed(hudRunnable, 800);
                return true;
            }

            @Override
            public boolean onSingleTapConfirmed(MotionEvent e) {
                if (playerView != null) {
                    if (playerView.isControllerFullyVisible()) {
                        // Do not hide overlay if user tapped inside visible controls
                        if (isTouchInsideView(topBar, e) ||
                                isTouchInsideView(skipButton, e) ||
                                isTouchInsideView(playerView.findViewById(androidx.media3.ui.R.id.exo_bottom_bar), e) ||
                                isTouchInsideView(playerView.findViewById(androidx.media3.ui.R.id.exo_center_controls), e)) {
                            return false;
                        }
                        playerView.hideController();
                    } else {
                        playerView.showController();
                    }
                }
                return true;
            }
        });

        rootLayout = new FrameLayout(this);
        rootLayout.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        // Media3 PlayerView
        playerView = new PlayerView(this);
        playerView.setControllerHideOnTouch(false);
        playerView.setLayoutParams(new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
        
        // Hide default settings button by removing it from parent layout to prevent standard picker
        try {
            View defaultSettings = playerView.findViewById(androidx.media3.ui.R.id.exo_settings);
            if (defaultSettings != null && defaultSettings.getParent() instanceof ViewGroup) {
                ((ViewGroup) defaultSettings.getParent()).removeView(defaultSettings);
            }
        } catch (Exception e) {
            Log.e("PlayerActivity", "Failed to remove default settings button: " + e.getMessage());
        }

        rootLayout.addView(playerView);

        // Top Overlay Controller Bar
        topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setBackgroundColor(0x80000000); // 50% semi-transparent black
        FrameLayout.LayoutParams topBarParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT);
        topBarParams.gravity = Gravity.TOP;
        topBar.setLayoutParams(topBarParams);
        wt = new WatchTogetherPlayer(this, new WatchTogetherPlayer.Host() {
            @Override
            public Player player() {
                return player;
            }

            @Override
            public void showOsd(String text) {
                showHudOverlay(text);
            }

            @Override
            public void hideControls() {
                if (playerView != null) playerView.hideController();
            }
        });
        topBar.setPadding(35, 25, 35, 25);
        topBar.setGravity(Gravity.CENTER_VERTICAL);

        // Back button
        ImageView backButton = new ImageView(this);
        backButton.setImageResource(R.drawable.ic_back);
        backButton.setScaleType(ImageView.ScaleType.FIT_CENTER);
        backButton.setColorFilter(0xFFFFFFFF); // Tint white
        int arrowSize = (int) (24 * getResources().getDisplayMetrics().density);
        LinearLayout.LayoutParams backParams = new LinearLayout.LayoutParams(arrowSize, arrowSize);
        backParams.setMargins(20, 0, 35, 0);
        backButton.setLayoutParams(backParams);
        backButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                releasePlayer();
                finish();
            }
        });
        topBar.addView(backButton);

        android.util.TypedValue outValue = new android.util.TypedValue();
        getTheme().resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, outValue, true);
        int btnSize = (int) (32 * getResources().getDisplayMetrics().density);

        // Previous Episode Button
        prevButton = new ImageView(this);
        prevButton.setImageResource(R.drawable.ic_prev);
        prevButton.setScaleType(ImageView.ScaleType.FIT_CENTER);
        prevButton.setColorFilter(0xFFFFFFFF);
        prevButton.setBackgroundResource(outValue.resourceId);
        LinearLayout.LayoutParams prevParams = new LinearLayout.LayoutParams(btnSize, btnSize);
        prevParams.setMargins(15, 0, 15, 0);
        prevButton.setLayoutParams(prevParams);
        prevButton.setPadding(6, 6, 6, 6);
        prevButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (prevEpisode != null) {
                    loadNewEpisode(prevEpisode);
                }
            }
        });
        topBar.addView(prevButton);

        // Title
        titleTextView = new TextView(this);
        titleTextView.setText(displayTitle);
        titleTextView.setTextColor(0xFFFFFFFF);
        titleTextView.setTextSize(18);
        titleTextView.setTypeface(null, Typeface.BOLD);
        titleTextView.setSingleLine(true);
        titleTextView.setEllipsize(android.text.TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                0, LinearLayout.LayoutParams.WRAP_CONTENT, 1.0f);
        titleTextView.setLayoutParams(titleParams);
        topBar.addView(titleTextView);

        // Next Episode Button
        nextButton = new ImageView(this);
        nextButton.setImageResource(R.drawable.ic_next);
        nextButton.setScaleType(ImageView.ScaleType.FIT_CENTER);
        nextButton.setColorFilter(0xFFFFFFFF);
        nextButton.setBackgroundResource(outValue.resourceId);
        LinearLayout.LayoutParams nextParams = new LinearLayout.LayoutParams(btnSize, btnSize);
        nextParams.setMargins(15, 0, 15, 0);
        nextButton.setLayoutParams(nextParams);
        nextButton.setPadding(6, 6, 6, 6);
        nextButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (nextEpisode != null) {
                    loadNewEpisode(nextEpisode);
                }
            }
        });
        topBar.addView(nextButton);

        int iconSize = (int) (36 * getResources().getDisplayMetrics().density);

        // Cast to TV icon
        btnCastIcon = new ImageView(this);
        LinearLayout.LayoutParams castParams = new LinearLayout.LayoutParams(iconSize, iconSize);
        castParams.setMargins(15, 0, 10, 0);
        btnCastIcon.setLayoutParams(castParams);
        btnCastIcon.setImageResource(R.drawable.ic_cast);
        btnCastIcon.setColorFilter(0xFFFFFFFF);
        btnCastIcon.setPadding(6, 6, 6, 6);
        btnCastIcon.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (isCastingToTv) {
                    showCastActiveDialog();
                } else {
                    showCastDialog();
                }
            }
        });
        wt.addButtons(topBar, iconSize);
        topBar.addView(btnCastIcon);

        // Picture-in-Picture icon (Android 8.0+)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
            ImageView btnPipIcon = new ImageView(this);
            LinearLayout.LayoutParams pipParams = new LinearLayout.LayoutParams(iconSize, iconSize);
            pipParams.setMargins(10, 0, 10, 0);
            btnPipIcon.setLayoutParams(pipParams);
            btnPipIcon.setImageResource(R.drawable.ic_pip);
            btnPipIcon.setColorFilter(0xFFFFFFFF);
            btnPipIcon.setPadding(6, 6, 6, 6);
            btnPipIcon.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    enterPipMode();
                }
            });
            topBar.addView(btnPipIcon);
        }

        // Settings gear icon
        ImageView btnSettingsIcon = new ImageView(this);
        LinearLayout.LayoutParams iconParams = new LinearLayout.LayoutParams(iconSize, iconSize);
        iconParams.setMargins(15, 0, 20, 0);
        btnSettingsIcon.setLayoutParams(iconParams);
        btnSettingsIcon.setImageResource(R.drawable.ic_settings);
        btnSettingsIcon.setColorFilter(0xFFFFFFFF);
        btnSettingsIcon.setPadding(6, 6, 6, 6);
        btnSettingsIcon.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                showCustomSettingsDialog();
            }
        });
        topBar.addView(btnSettingsIcon);

        rootLayout.addView(topBar);

        // Volume / Brightness HUD Center Overlay
        hudTextView = new TextView(this);
        FrameLayout.LayoutParams hudParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT);
        hudParams.gravity = Gravity.CENTER;
        hudTextView.setLayoutParams(hudParams);
        hudTextView.setTextColor(0xFFFFFFFF);
        hudTextView.setTextSize(20);
        hudTextView.setPadding(50, 25, 50, 25);
        hudTextView.setVisibility(View.GONE);
        GradientDrawable hudBg = new GradientDrawable();
        hudBg.setColor(0xAA000000);
        hudBg.setCornerRadius(25);
        hudTextView.setBackground(hudBg);
        rootLayout.addView(hudTextView);

        // Floating skip Intro / Outro borderless button at the right side of the screen
        skipButton = new android.widget.ImageButton(this);
        float density = getResources().getDisplayMetrics().density;
        int skipBtnSize = (int) (48 * density);
        FrameLayout.LayoutParams skipParams = new FrameLayout.LayoutParams(skipBtnSize, skipBtnSize);
        skipParams.gravity = Gravity.CENTER_VERTICAL | Gravity.RIGHT;
        skipParams.setMargins(0, 0, (int) (24 * density), 0);
        skipButton.setLayoutParams(skipParams);
        
        // Borderless transparent background
        skipButton.setBackgroundColor(android.graphics.Color.TRANSPARENT);
        
        // Load sharp custom vector skip icon
        skipButton.setImageResource(R.drawable.ic_skip);
        skipButton.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        skipButton.setColorFilter(0xFFFFFFFF);
        skipButton.setVisibility(View.GONE);
        // Centered Loading Overlay (Circular ProgressBar + Text)
        loadingLayout = new LinearLayout(this);
        loadingLayout.setOrientation(LinearLayout.VERTICAL);
        loadingLayout.setGravity(Gravity.CENTER);
        int padH = (int) (40 * density);
        int padV = (int) (30 * density);
        loadingLayout.setPadding(padH, padV, padH, padV);
        GradientDrawable loadingBg = new GradientDrawable();
        loadingBg.setColor(0xD9000000);
        loadingBg.setCornerRadius((int) (24 * density));
        loadingLayout.setBackground(loadingBg);

        loadingSpinner = new ProgressBar(this);
        loadingSpinner.setIndeterminate(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            loadingSpinner.setIndeterminateTintList(android.content.res.ColorStateList.valueOf(0xFFFFFFFF));
        }
        int spinnerSize = (int) (48 * density);
        LinearLayout.LayoutParams spinnerParams = new LinearLayout.LayoutParams(spinnerSize, spinnerSize);
        spinnerParams.gravity = Gravity.CENTER_HORIZONTAL;
        loadingLayout.addView(loadingSpinner, spinnerParams);

        loadingTextView = new TextView(this);
        loadingTextView.setTextColor(0xFFFFFFFF);
        loadingTextView.setTextSize(16);
        loadingTextView.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        loadingTextView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams textParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        textParams.gravity = Gravity.CENTER_HORIZONTAL;
        textParams.topMargin = (int) (14 * density);
        loadingLayout.addView(loadingTextView, textParams);

        FrameLayout.LayoutParams loadingOverlayParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT);
        loadingOverlayParams.gravity = Gravity.CENTER;
        loadingLayout.setLayoutParams(loadingOverlayParams);
        loadingLayout.setVisibility(View.GONE);
        rootLayout.addView(loadingLayout);

        // Cast full-screen overlay view
        initCastOverlayView();

        wt.addOverlay(rootLayout);
        setContentView(rootLayout);
        wt.localLoad(watchTogetherMedia());

        // Initialize highlights overlay view on ExoPlayer seekbar
        initSeekbarHighlightsOverlay();

        // Update Prev and Next episode button states
        updatePrevNextButtons();

        // Bind topBar visibility to ExoPlayer controls visibility
        playerView.setControllerVisibilityListener(new PlayerView.ControllerVisibilityListener() {
            @Override
            public void onVisibilityChanged(int visibility) {
                // The room's chat box sits where the controls are while typing.
                if (visibility == View.VISIBLE && wt != null && wt.isTyping()) {
                    playerView.post(() -> playerView.hideController());
                }
                topBar.setVisibility(visibility);
            }
        });

        // Fetch settings and history progress in background
        fetchHistoryAndSettings();
        checkAndShowWatchPrompt();

        // Start background fetch to retrieve sources
        showLoading("Loading stream...");
        fetchSourcesNatively(animeId, currentEpisodeId, episodeNumber, downloaded, subdub, provider);
    }

    private View watchPromptBanner = null;

    private int dpToPx(int dp) {
        return Math.round(dp * getResources().getDisplayMetrics().density);
    }

    private void checkAndShowWatchPrompt() {
        if (!"Anime".equals(mediaType) || animeId == null || animeId.isEmpty()) return;
        new Thread(() -> {
            try {
                String urlStr = "http://127.0.0.1:9545/api/library/prompt-watch-status?type=Anime&id="
                        + URLEncoder.encode(animeId, "UTF-8")
                        + (malid != null && !malid.isEmpty() ? "&malid=" + URLEncoder.encode(malid, "UTF-8") : "");
                HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
                conn.setConnectTimeout(3000);
                conn.setReadTimeout(5000);
                if (conn.getResponseCode() != 200) {
                    conn.disconnect();
                    return;
                }
                BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream()));
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
                br.close();
                conn.disconnect();

                JSONObject data = new JSONObject(sb.toString());
                if (!data.optBoolean("shouldPrompt", false)) return;

                final String promptTitle = !animeTitle.isEmpty() ? animeTitle : data.optString("title", "this anime");
                final String effMalId = data.optString("malid", malid != null ? malid : "");
                final String effAnilistId = data.optString("anilistId", "");
                final org.json.JSONArray trackersArr = data.optJSONArray("trackersToAdd");
                StringBuilder trackerLabel = new StringBuilder();
                if (trackersArr != null) {
                    for (int i = 0; i < trackersArr.length(); i++) {
                        String t = trackersArr.optString(i, "");
                        String pretty = "mal".equals(t) ? "MAL" : "anilist".equals(t) ? "AniList" : "mangabaka".equals(t) ? "MangaBaka" : t;
                        if (!pretty.isEmpty()) {
                            if (trackerLabel.length() > 0) trackerLabel.append(", ");
                            trackerLabel.append(pretty);
                        }
                    }
                }
                final String msg = trackerLabel.length() > 0
                        ? "Add " + promptTitle + " to Watching on " + trackerLabel + "?"
                        : "Add " + promptTitle + " to Watching?";

                runOnUiThread(() -> showWatchPromptBanner(msg, promptTitle, effMalId, effAnilistId, trackersArr));
            } catch (Exception ignored) {}
        }, "watch-prompt-check").start();
    }

    private void showWatchPromptBanner(
            String msg,
            String promptTitle,
            String effMalId,
            String effAnilistId,
            org.json.JSONArray trackersArr
    ) {
        if (rootLayout == null || isFinishing()) return;
        if (watchPromptBanner != null) {
            rootLayout.removeView(watchPromptBanner);
            watchPromptBanner = null;
        }

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        android.graphics.drawable.GradientDrawable bg = new android.graphics.drawable.GradientDrawable();
        bg.setColor(0xE618181B);
        bg.setCornerRadius(dpToPx(12));
        bg.setStroke(dpToPx(1), 0x33FFFFFF);
        card.setBackground(bg);
        int pad = dpToPx(12);
        card.setPadding(pad, pad, pad, pad);

        FrameLayout.LayoutParams cardLp = new FrameLayout.LayoutParams(
                dpToPx(320),
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP | Gravity.END
        );
        cardLp.setMargins(dpToPx(16), dpToPx(56), dpToPx(16), dpToPx(16));
        card.setLayoutParams(cardLp);

        TextView tv = new TextView(this);
        tv.setText(msg);
        tv.setTextColor(0xFFFFFFFF);
        tv.setTextSize(13);
        card.addView(tv);

        LinearLayout btnRow = new LinearLayout(this);
        btnRow.setOrientation(LinearLayout.HORIZONTAL);
        btnRow.setGravity(Gravity.END);
        LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
        rowLp.topMargin = dpToPx(10);
        btnRow.setLayoutParams(rowLp);

        android.widget.Button noBtn = new android.widget.Button(this);
        noBtn.setText("No");
        noBtn.setAllCaps(false);
        noBtn.setTextColor(0xFFFFFFFF);
        noBtn.setTextSize(12);
        android.graphics.drawable.GradientDrawable noBg = new android.graphics.drawable.GradientDrawable();
        noBg.setColor(0x22FFFFFF);
        noBg.setCornerRadius(dpToPx(8));
        noBtn.setBackground(noBg);
        LinearLayout.LayoutParams noLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                dpToPx(34)
        );
        noLp.rightMargin = dpToPx(8);
        noBtn.setLayoutParams(noLp);
        noBtn.setOnClickListener(v -> {
            if (watchPromptBanner != null) {
                rootLayout.removeView(watchPromptBanner);
                watchPromptBanner = null;
            }
        });

        android.widget.Button yesBtn = new android.widget.Button(this);
        yesBtn.setText("Yes");
        yesBtn.setAllCaps(false);
        yesBtn.setTextColor(0xFFFFFFFF);
        yesBtn.setTextSize(12);
        android.graphics.drawable.GradientDrawable yesBg = new android.graphics.drawable.GradientDrawable();
        yesBg.setColor(0xFF8B5CF6);
        yesBg.setCornerRadius(dpToPx(8));
        yesBtn.setBackground(yesBg);
        LinearLayout.LayoutParams yesLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                dpToPx(34)
        );
        yesBtn.setLayoutParams(yesLp);
        yesBtn.setOnClickListener(v -> {
            if (watchPromptBanner != null) {
                rootLayout.removeView(watchPromptBanner);
                watchPromptBanner = null;
            }
            new Thread(() -> {
                try {
                    JSONObject body = new JSONObject();
                    body.put("type", "Anime");
                    body.put("id", animeId);
                    body.put("title", promptTitle);
                    body.put("provider", provider != null ? provider : "");
                    body.put("malid", effMalId);
                    body.put("anilistId", effAnilistId);
                    if (trackersArr != null) body.put("trackersToAdd", trackersArr);

                    HttpURLConnection conn = (HttpURLConnection) new URL("http://127.0.0.1:9545/api/library/quick-add-watching").openConnection();
                    conn.setRequestMethod("POST");
                    conn.setRequestProperty("Content-Type", "application/json");
                    conn.setDoOutput(true);
                    conn.setConnectTimeout(3000);
                    conn.setReadTimeout(10000);
                    try (java.io.OutputStream os = conn.getOutputStream()) {
                        os.write(body.toString().getBytes("UTF-8"));
                    }
                    int code = conn.getResponseCode();
                    conn.disconnect();
                    if (code >= 200 && code < 300) {
                        runOnUiThread(() -> Toast.makeText(PlayerActivity.this, "Added to Watching!", Toast.LENGTH_SHORT).show());
                    }
                } catch (Exception ignored) {}
            }, "watch-prompt-accept").start();
        });

        btnRow.addView(noBtn);
        btnRow.addView(yesBtn);
        card.addView(btnRow);

        watchPromptBanner = card;
        rootLayout.addView(card);
        card.postDelayed(() -> {
            if (watchPromptBanner == card && rootLayout != null) {
                rootLayout.removeView(card);
                watchPromptBanner = null;
            }
        }, 12000);
    }

    private void initSeekbarHighlightsOverlay() {
        try {
            final View timeBarView = playerView.findViewById(androidx.media3.ui.R.id.exo_progress);
            if (timeBarView != null && timeBarView.getParent() instanceof ViewGroup) {
                final ViewGroup parent = (ViewGroup) timeBarView.getParent();
                int index = parent.indexOfChild(timeBarView);
                ViewGroup.LayoutParams originalParams = timeBarView.getLayoutParams();

                parent.removeView(timeBarView);

                // Subclass FrameLayout to invalidate the highlights overlay on every dispatchDraw pass.
                // This ensures it stays perfectly in sync with the seekbar's alpha/translation animation frames.
                FrameLayout container = new FrameLayout(this) {
                    @Override
                    protected void dispatchDraw(Canvas canvas) {
                        if (highlightsOverlayView != null) {
                            highlightsOverlayView.invalidate();
                        }
                        super.dispatchDraw(canvas);
                    }
                };
                
                highlightsOverlayView = new HighlightsOverlayView(this);
                highlightsOverlayView.setClickable(false);
                highlightsOverlayView.setFocusable(false);
                highlightsOverlayView.setTimeBarView(timeBarView);

                FrameLayout.LayoutParams layoutParams = new FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT);

                container.addView(highlightsOverlayView, layoutParams);
                container.addView(timeBarView, new FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT));

                parent.addView(container, index, originalParams);
            }
        } catch (Exception e) {
            Log.e("PlayerActivity", "Failed to initialize seekbar highlights overlay: " + e.getMessage());
        }
    }

    private void updatePrevNextButtons() {
        prevEpisode = null;
        nextEpisode = null;

        Log.d("PlayerActivity", "updatePrevNextButtons start: currentEpisodeId=" + currentEpisodeId + ", episodeNumber=" + episodeNumber);

        if (episodesListArray != null && episodesListArray.length() > 0) {
            try {
                int currentIndex = -1;
                List<JSONObject> sortedList = new ArrayList<>();
                for (int i = 0; i < episodesListArray.length(); i++) {
                    sortedList.add(episodesListArray.getJSONObject(i));
                }
                
                java.util.Collections.sort(sortedList, new java.util.Comparator<JSONObject>() {
                    @Override
                    public int compare(JSONObject a, JSONObject b) {
                        double numA = a.optDouble("number", 0.0);
                        double numB = b.optDouble("number", 0.0);
                        return Double.compare(numA, numB);
                    }
                });

                for (int i = 0; i < sortedList.size(); i++) {
                    JSONObject ep = sortedList.get(i);
                    String epId = ep.optString("id", "");
                    if (!epId.isEmpty() && epId.equals(currentEpisodeId)) {
                        currentIndex = i;
                        break;
                    }
                    double epNum = ep.optDouble("number", -1.0);
                    if (Math.abs(epNum - episodeNumber) < 0.01) {
                        currentIndex = i;
                        break;
                    }
                }

                Log.d("PlayerActivity", "updatePrevNextButtons match result: currentIndex=" + currentIndex + ", listSize=" + sortedList.size());

                if (currentIndex != -1) {
                    if (currentIndex > 0) {
                        prevEpisode = sortedList.get(currentIndex - 1);
                    }
                    if (currentIndex < sortedList.size() - 1) {
                        nextEpisode = sortedList.get(currentIndex + 1);
                    }
                }
            } catch (Exception e) {
                Log.e("PlayerActivity", "Failed updating prev/next targets: " + e.getMessage());
            }
        }

        Log.d("PlayerActivity", "updatePrevNextButtons outcomes: prevEpisode=" 
            + (prevEpisode != null ? prevEpisode.optDouble("number") : "null") 
            + ", nextEpisode=" 
            + (nextEpisode != null ? nextEpisode.optDouble("number") : "null"));

        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (prevButton != null) {
                    if (prevEpisode != null) {
                        prevButton.setAlpha(1.0f);
                        prevButton.setEnabled(true);
                        prevButton.setClickable(true);
                    } else {
                        prevButton.setAlpha(0.3f);
                        prevButton.setEnabled(false);
                        prevButton.setClickable(false);
                    }
                }
                if (nextButton != null) {
                    if (nextEpisode != null) {
                        nextButton.setAlpha(1.0f);
                        nextButton.setEnabled(true);
                        nextButton.setClickable(true);
                    } else {
                        nextButton.setAlpha(0.3f);
                        nextButton.setEnabled(false);
                        nextButton.setClickable(false);
                    }
                }
            }
        });
    }

    private void loadNewEpisode(JSONObject ep) {
        if (isActivityDead()) return;
        try {
            double nextEpNum = ep.optDouble("number", 0.0);
            showLoading("Loading Episode " + formatEpisodeNumber(nextEpNum) + "...");
            if (player != null) {
                player.pause();
                player.stop();
                player.release();
                player = null;
            }
            if (rawPlayer != null) {
                rawPlayer.pause();
                rawPlayer.stop();
                rawPlayer.release();
                rawPlayer = null;
            }
            
            skipButton.setVisibility(View.GONE);
            if (highlightsOverlayView != null) {
                highlightsOverlayView.setSkipTimes(null, 0);
            }
            
            currentEpisodeId = ep.getString("id");
            episodeNumber = nextEpNum;
            season = Math.max(1, ep.optInt("season", season));
            if (wt != null) wt.localLoad(watchTogetherMedia());
            
            skipTimesArray = new JSONArray();
            hasSeekedToProgress = false;
            lastProgressTimeSecs = -1;
            hasFetchedSkipTimes = false;
            isFetchingSkipTimes = false;
            
            String epTitle = ep.optString("title", "");
            if (epTitle.isEmpty()) {
                titleTextView.setText("EP: " + formatEpisodeNumber(episodeNumber));
            } else {
                titleTextView.setText("EP: " + formatEpisodeNumber(episodeNumber) + " | " + epTitle);
            }
            
            updatePrevNextButtons();
            fetchHistoryAndSettings();
            fetchSourcesNatively(animeId, currentEpisodeId, episodeNumber, downloaded, subdub, provider);
            
        } catch (Exception e) {
            hideLoading();
            Log.e("PlayerActivity", "Failed to load new episode: " + e.getMessage());
            Toast.makeText(this, "Failed loading next episode: " + e.getMessage(), Toast.LENGTH_SHORT).show();
        }
    }

    private String formatEpisodeNumber(double epNum) {
        if (epNum == (long) epNum) {
            return String.format("%d", (long) epNum);
        } else {
            return String.format("%s", epNum);
        }
    }

    private void fetchSourcesNatively(final String animeId, final String ep, final double epNum, final boolean downloaded, final String subdub, final String provider) {
        if (isActivityDead()) return;
        android.util.Log.d("PlayerActivity", "fetchSourcesNatively: ep=" + ep + ", provider=" + provider + ", downloaded=" + downloaded);
        showLoading("Fetching video sources...");
        hudTextView.setVisibility(View.GONE);
        hudHandler.removeCallbacks(hudRunnable);

        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    if (isActivityDead()) return;
                    if (mediaType == null || mediaType.isEmpty() || mediaType.equalsIgnoreCase("Anime")) {
                        if ((ep != null && (ep.startsWith("tv:") || ep.startsWith("movie:")))
                            || (currentEpisodeId != null && (currentEpisodeId.startsWith("tv:") || currentEpisodeId.startsWith("movie:")))
                            || (animeId != null && (animeId.startsWith("tv:") || animeId.startsWith("movie:")))) {
                            mediaType = "Movies";
                        }
                    }
                    JSONObject body = new JSONObject();
                    body.put("type", mediaType);
                    if (downloaded) {
                        body.put("ep", animeId);
                        body.put("epNum", epNum);
                        body.put("Downloaded", true);
                        body.put("subdub", subdub);
                    } else {
                        body.put("ep", ep);
                        body.put("Downloaded", false);
                        body.put("subdub", subdub);
                        if (provider != null && !provider.isEmpty() && !provider.equalsIgnoreCase("Anime") && !provider.equalsIgnoreCase("Movies")) {
                            body.put("provider", provider);
                        }
                    }

                    URL url = new URL("http://127.0.0.1:9545/api/watch");
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("POST");
                    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    conn.setRequestProperty("Accept", "application/json");
                    conn.setDoOutput(true);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(15000);

                    try (OutputStream os = conn.getOutputStream()) {
                        byte[] input = body.toString().getBytes("utf-8");
                        os.write(input, 0, input.length);
                    }

                    int code = conn.getResponseCode();
                    if (code == 200) {
                        BufferedReader br = new BufferedReader(
                                new InputStreamReader(conn.getInputStream(), "utf-8"));
                        StringBuilder response = new StringBuilder();
                        String responseLine = null;
                        while ((responseLine = br.readLine()) != null) {
                            response.append(responseLine.trim());
                        }
                        
                        final JSONObject data = new JSONObject(response.toString());
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                if (isActivityDead()) return;
                                onSourcesFetched(data);
                            }
                        });
                    } else {
                        throw new Exception("HTTP error code: " + code);
                    }
                } catch (final Exception e) {
                    Log.e("PlayerActivity", "Failed to fetch sources: " + e.getMessage());
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            if (isActivityDead()) return;
                            hideLoading();
                            hudTextView.setVisibility(View.GONE);
                            showErrorAndFinish("Failed to load video player resources: " + e.getMessage());
                        }
                    });
                }
            }
        }).start();
    }

    private String normalizeLangCode(String str) {
        if (str == null) return "";
        String s = str.toLowerCase().trim();
        if (s.equals("en") || s.equals("eng") || s.contains("english")) return "english";
        if (s.equals("jp") || s.equals("jpn") || s.contains("japanese")) return "japanese";
        if (s.equals("es") || s.equals("spa") || s.contains("spanish")) return "spanish";
        if (s.equals("fr") || s.equals("fra") || s.equals("fre") || s.contains("french")) return "french";
        if (s.equals("de") || s.equals("deu") || s.equals("ger") || s.contains("german")) return "german";
        if (s.equals("it") || s.equals("ita") || s.contains("italian")) return "italian";
        if (s.equals("ru") || s.equals("rus") || s.contains("russian")) return "russian";
        if (s.equals("pt") || s.equals("por") || s.contains("portuguese") || s.contains("brazilian")) return "portuguese";
        if (s.equals("zh") || s.equals("zho") || s.contains("chinese")) return "chinese";
        if (s.equals("ar") || s.equals("ara") || s.contains("arabic")) return "arabic";
        if (s.equals("id") || s.equals("ind") || s.contains("indonesian")) return "indonesian";
        if (s.equals("th") || s.equals("tha") || s.contains("thai")) return "thai";
        if (s.equals("vi") || s.equals("vie") || s.contains("vietnamese")) return "vietnamese";
        return s;
    }

    private boolean isLanguagePreferred(String subLang, List<String> preferredLanguages) {
        if (subLang == null || subLang.trim().isEmpty()) return false;
        if (preferredLanguages == null) return true;
        if (preferredLanguages.isEmpty()) return false;

        String sLower = subLang.toLowerCase().trim();
        String[] tokens = sLower.split("[\\s\\-_,()\\[\\]]+");

        for (String pref : preferredLanguages) {
            if (pref == null) continue;
            String pLower = pref.toLowerCase().trim();
            if (pLower.isEmpty()) continue;

            if (sLower.equals(pLower) || sLower.contains(pLower)) return true;

            List<String> targetCodes = new ArrayList<>();
            if (pLower.equals("english")) { targetCodes.add("en"); targetCodes.add("eng"); }
            else if (pLower.equals("spanish")) { targetCodes.add("es"); targetCodes.add("spa"); }
            else if (pLower.equals("french")) { targetCodes.add("fr"); targetCodes.add("fre"); targetCodes.add("fra"); }
            else if (pLower.equals("german")) { targetCodes.add("de"); targetCodes.add("ger"); targetCodes.add("deu"); }
            else if (pLower.equals("italian")) { targetCodes.add("it"); targetCodes.add("ita"); }
            else if (pLower.equals("portuguese")) { targetCodes.add("pt"); targetCodes.add("por"); }
            else if (pLower.equals("russian")) { targetCodes.add("ru"); targetCodes.add("rus"); }
            else if (pLower.equals("japanese")) { targetCodes.add("ja"); targetCodes.add("jpn"); }
            else if (pLower.equals("chinese")) { targetCodes.add("zh"); targetCodes.add("chi"); targetCodes.add("zho"); }
            else if (pLower.equals("arabic")) { targetCodes.add("ar"); targetCodes.add("ara"); }
            else if (pLower.equals("hindi")) { targetCodes.add("hi"); targetCodes.add("hin"); }
            else if (pLower.equals("indonesian")) { targetCodes.add("id"); targetCodes.add("ind"); }
            else if (pLower.equals("thai")) { targetCodes.add("th"); targetCodes.add("tha"); }
            else if (pLower.equals("vietnamese")) { targetCodes.add("vi"); targetCodes.add("vie"); }
            else {
                if (pLower.length() >= 2) targetCodes.add(pLower.substring(0, 2));
                if (pLower.length() >= 3) targetCodes.add(pLower.substring(0, 3));
            }

            for (String t : tokens) {
                if (targetCodes.contains(t)) return true;
            }
            for (String code : targetCodes) {
                if (sLower.equals(code) || sLower.startsWith(code + "_") || sLower.startsWith(code + "-")) {
                    return true;
                }
            }
        }
        return false;
    }

    private JSONArray filterSubtitlesByPreference(JSONArray input) {
        if (input == null || input.length() == 0) return new JSONArray();
        if (preferredSubtitleLanguagesExplicitlyLoaded && preferredSubtitleLanguagesList.isEmpty()) {
            return new JSONArray();
        }
        List<String> prefs = preferredSubtitleLanguagesList;
        if (prefs.isEmpty() && !preferredSubtitleLanguagesExplicitlyLoaded) {
            prefs = java.util.Collections.singletonList(preferredSubtitleLang);
        }

        JSONArray filtered = new JSONArray();
        for (int i = 0; i < input.length(); i++) {
            JSONObject subObj = input.optJSONObject(i);
            if (subObj == null) continue;
            String rawLang = subObj.optString("lang", null);
            String url = subObj.optString("url", "");
            String formattedLabel = formatSubtitleLabel(rawLang, url, i);
            if (isLanguagePreferred(formattedLabel, prefs) || (rawLang != null && isLanguagePreferred(rawLang, prefs))) {
                filtered.put(subObj);
            }
        }
        return filtered;
    }

    private void applyPreferredSubtitleLanguage() {
        if (subtitlesArray == null || subtitlesArray.length() == 0) {
            selectedSubtitleIndex = -1;
            return;
        }

        if (preferredSubtitleLanguagesExplicitlyLoaded && preferredSubtitleLanguagesList.isEmpty()) {
            selectedSubtitleIndex = -1;
            return;
        }

        List<String> prefs = preferredSubtitleLanguagesList;
        if (prefs.isEmpty()) {
            prefs = java.util.Collections.singletonList(preferredSubtitleLang);
        }

        int matchedIdx = -1;
        for (int i = 0; i < subtitlesArray.length(); i++) {
            JSONObject subObj = subtitlesArray.optJSONObject(i);
            if (subObj == null) continue;
            String rawLang = subObj.optString("lang", null);
            String url = subObj.optString("url", "");
            String formattedLabel = formatSubtitleLabel(rawLang, url, i);
            if (isLanguagePreferred(formattedLabel, prefs) || (rawLang != null && isLanguagePreferred(rawLang, prefs))) {
                matchedIdx = i;
                break;
            }
        }

        if (matchedIdx != -1) {
            selectedSubtitleIndex = matchedIdx;
        } else if (subtitlesArray.length() > 0 && !preferredSubtitleLanguagesExplicitlyLoaded) {
            selectedSubtitleIndex = 0;
        } else {
            selectedSubtitleIndex = -1;
        }
    }

    private void sortSourcesByPreferredQuality(String preferredQual) {
        if (sourcesArray == null || sourcesArray.length() <= 1) return;

        try {
            List<JSONObject> list = new ArrayList<>();
            for (int i = 0; i < sourcesArray.length(); i++) {
                list.add(sourcesArray.getJSONObject(i));
            }

            java.util.Collections.sort(list, new Comparator<JSONObject>() {
                private int parseQualityNum(JSONObject s) {
                    String q = (s.optString("quality", "") + " " + s.optString("name", "")).toLowerCase();
                    java.util.regex.Matcher m = java.util.regex.Pattern.compile("(\\d+)p").matcher(q);
                    if (m.find()) {
                        try { return Integer.parseInt(m.group(1)); } catch (Exception e) {}
                    }
                    if (q.contains("1080")) return 1080;
                    if (q.contains("720")) return 720;
                    if (q.contains("480")) return 480;
                    if (q.contains("360")) return 360;
                    return 0;
                }

                @Override
                public int compare(JSONObject a, JSONObject b) {
                    return Integer.compare(parseQualityNum(b), parseQualityNum(a));
                }
            });

            String prefNorm = preferredQual != null ? preferredQual.toLowerCase().trim() : "highest";
            if (!prefNorm.equals("highest") && !prefNorm.equals("auto") && !prefNorm.equals("default")) {
                int prefNum = 0;
                try {
                    String numStr = prefNorm.replaceAll("\\D+", "");
                    if (!numStr.isEmpty()) prefNum = Integer.parseInt(numStr);
                } catch (Exception ignored) {}

                if (prefNum > 0) {
                    for (int i = 0; i < list.size(); i++) {
                        String q = list.get(i).optString("quality", "").toLowerCase();
                        if (q.contains(String.valueOf(prefNum))) {
                            JSONObject matched = list.remove(i);
                            list.add(0, matched);
                            break;
                        }
                    }
                }
            }

            JSONArray sorted = new JSONArray();
            for (JSONObject item : list) {
                sorted.put(item);
            }
            sourcesArray = sorted;
        } catch (Exception e) {
            Log.e("PlayerActivity", "Failed sorting sources by quality: " + e.getMessage());
        }
    }

    private void onSourcesFetched(JSONObject data) {
        if (isActivityDead()) return;
        try {
            hudTextView.setVisibility(View.GONE);

            sourcesArray = data.optJSONArray("sources");
            rawSubtitlesArray = data.optJSONArray("subtitles");
            if (rawSubtitlesArray == null) {
                rawSubtitlesArray = new JSONArray();
            }
            subtitlesArray = filterSubtitlesByPreference(rawSubtitlesArray);
            skipTimesArray = data.optJSONArray("skipTimes");

            if (sourcesArray == null) {
                sourcesArray = new JSONArray();
            }
            if (subtitlesArray == null) {
                subtitlesArray = new JSONArray();
            }
            if (skipTimesArray == null) {
                skipTimesArray = new JSONArray();
            }

            sortSourcesByPreferredQuality(preferredQuality);
            applyPreferredSubtitleLanguage();

            if (sourcesArray.length() == 0) {
                // The backend says why, e.g. none of the user's dub languages is available
                String reason = data.optString("message", "");
                showErrorAndFinish(reason.isEmpty() ? "No video sources found for this episode." : reason);
                return;
            }

            resolveServerWithFallback(0);

        } catch (Exception e) {
            Log.e("PlayerActivity", "Error processing fetched sources: " + e.getMessage());
            showErrorAndFinish("Failed processing video sources: " + e.getMessage());
        }
    }

    private void showErrorAndFinish(String message) {
        hideLoading();
        releasePlayer();
        AlertDialog.Builder builder = new AlertDialog.Builder(this);
        builder.setMessage(message);
        builder.setPositiveButton("OK", new DialogInterface.OnClickListener() {
            @Override
            public void onClick(DialogInterface dialog, int which) {
                finish();
            }
        });
        builder.setCancelable(false);
        builder.show();
    }

    private Map<String, String> extractHeadersForSource(JSONObject sourceObj) {
        final Map<String, String> headersMap = new HashMap<>();
        if (sourceObj == null) return headersMap;
        JSONObject hdrs = sourceObj.optJSONObject("headers");
        if (hdrs != null) {
            java.util.Iterator<String> keys = hdrs.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                try {
                    headersMap.put(key, hdrs.getString(key));
                } catch (Exception ignored) {}
            }
        }
        String url = sourceObj.optString("url", "");
        if (!url.isEmpty()) {
            Map<String, String> dbHeaders = AppDatabase.getHeadersForUrl(this, url);
            for (Map.Entry<String, String> entry : dbHeaders.entrySet()) {
                if (!headersMap.containsKey(entry.getKey())) {
                    headersMap.put(entry.getKey(), entry.getValue());
                }
            }
            String webViewCookie = CookieManager.getInstance().getCookie(url);
            if (webViewCookie != null && !webViewCookie.isEmpty()) {
                headersMap.put("Cookie", webViewCookie);
            }
        }
        return headersMap;
    }

    private void resolveServerWithFallback(final int startIndex) {
        if (isActivityDead()) return;
        if (sourcesArray == null || startIndex >= sourcesArray.length()) {
            showErrorAndFinish("No video sources found for this episode.");
            return;
        }

        currentSourceIndex = startIndex;
        final JSONObject sourceObj;
        try {
            sourceObj = sourcesArray.getJSONObject(startIndex);
        } catch (Exception e) {
            showErrorAndFinish("Failed reading source data: " + e.getMessage());
            return;
        }

        boolean isUnresolved = sourceObj.optBoolean("isUnresolved", false) 
                || !sourceObj.has("url") 
                || sourceObj.optString("url", "").isEmpty();

        if (!isUnresolved) {
            currentVideoUrl = sourceObj.optString("url", "");
            final Map<String, String> headersMap = extractHeadersForSource(sourceObj);
            initializePlayer(currentVideoUrl, headersMap);
            return;
        }

        String serverLabel = getServerLabel(sourceObj, startIndex);
        showLoading("Resolving " + serverLabel + "...");
        if (hudTextView != null) hudTextView.setVisibility(View.GONE);

        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    if (isActivityDead()) return;
                    if (mediaType == null || mediaType.isEmpty() || mediaType.equalsIgnoreCase("Anime")) {
                        if ((currentEpisodeId != null && (currentEpisodeId.startsWith("tv:") || currentEpisodeId.startsWith("movie:")))
                            || (animeId != null && (animeId.startsWith("tv:") || animeId.startsWith("movie:")))) {
                            mediaType = "Movies";
                        }
                    }
                    JSONObject body = new JSONObject();
                    body.put("type", mediaType);
                    if (provider != null && !provider.isEmpty() && !provider.equalsIgnoreCase("Anime") && !provider.equalsIgnoreCase("Movies")) {
                        body.put("provider", provider);
                    }
                    body.put("server", sourceObj);
                    if (subdub != null) {
                        body.put("subdub", subdub);
                    }

                    URL url = new URL("http://127.0.0.1:9545/api/watch/server");
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("POST");
                    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    conn.setRequestProperty("Accept", "application/json");
                    conn.setDoOutput(true);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(15000);

                    try (OutputStream os = conn.getOutputStream()) {
                        byte[] input = body.toString().getBytes("utf-8");
                        os.write(input, 0, input.length);
                    }

                    int code = conn.getResponseCode();
                    if (code == 200) {
                        BufferedReader br = new BufferedReader(
                                new InputStreamReader(conn.getInputStream(), "utf-8"));
                        StringBuilder response = new StringBuilder();
                        String line;
                        while ((line = br.readLine()) != null) {
                            response.append(line.trim());
                        }
                        final JSONObject resolved = new JSONObject(response.toString());
                        final String resUrl = resolved.optString("url", "");
                        final boolean hasError = resolved.optBoolean("error", false);

                        if (!resUrl.isEmpty() && !hasError) {
                            runOnUiThread(new Runnable() {
                                @Override
                                public void run() {
                                    if (isActivityDead()) return;
                                    if (hudTextView != null) hudTextView.setVisibility(View.GONE);
                                    showLoading("Connecting stream...");
                                    try {
                                        sourceObj.put("url", resUrl);
                                        sourceObj.put("isUnresolved", false);
                                        JSONObject resHeaders = resolved.optJSONObject("headers");
                                        if (resHeaders != null) {
                                            sourceObj.put("headers", resHeaders);
                                        }
                                        JSONArray resSubs = resolved.optJSONArray("subtitles");
                                        if (resSubs != null && resSubs.length() > 0) {
                                            rawSubtitlesArray = resSubs;
                                            subtitlesArray = filterSubtitlesByPreference(rawSubtitlesArray);
                                            applyPreferredSubtitleLanguage();
                                        }
                                    } catch (Exception ignored) {}
                                    currentVideoUrl = resUrl;
                                    final Map<String, String> headersMap = extractHeadersForSource(sourceObj);
                                    initializePlayer(currentVideoUrl, headersMap);
                                }
                            });
                            return;
                        }
                        String errMsg = resolved.optString("message", "Server resolution returned empty stream URL");
                        throw new Exception(errMsg + " (HTTP " + code + ")");
                    }
                    throw new Exception("Server resolution request failed (HTTP " + code + ")");
                } catch (final Exception e) {
                    Log.w("PlayerActivity", "Server #" + (startIndex + 1) + " resolution failed: " + e.getMessage());
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            if (isActivityDead()) return;
                            if (startIndex + 1 < sourcesArray.length()) {
                                Log.i("PlayerActivity", "Falling back to next server #" + (startIndex + 2));
                                showLoading("Trying server #" + (startIndex + 2) + "...");
                                resolveServerWithFallback(startIndex + 1);
                            } else {
                                hideLoading();
                                if (hudTextView != null) hudTextView.setVisibility(View.GONE);
                                showErrorAndFinish("Failed to resolve stream servers: " + e.getMessage());
                            }
                        }
                    });
                }
            }
        }).start();
    }

    private void initializePlayer(String videoUrl, final Map<String, String> headers) {
        if (isActivityDead()) return;
        this.currentVideoUrl = videoUrl;
        this.currentHeaders = headers;
        try {
            if (videoUrl != null && videoUrl.startsWith("/")) {
                videoUrl = "http://127.0.0.1:9545" + videoUrl;
            }
            if (mediaSession != null) {
                try {
                    mediaSession.release();
                } catch (Exception ignored) {}
                mediaSession = null;
            }
            if (player != null) {
                player.release();
            }
            if (rawPlayer != null) {
                rawPlayer.release();
            }

            Log.d("PlayerActivity", "initializePlayer: videoUrl=" + videoUrl + ", headers=" + headers.toString());
            DefaultRenderersFactory renderersFactory = new DefaultRenderersFactory(this)
                    .setEnableAudioTrackPlaybackParams(true);
            AudioAttributes audioAttributes = new AudioAttributes.Builder()
                    .setUsage(C.USAGE_MEDIA)
                    .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                    .build();
            rawPlayer = new ExoPlayer.Builder(this, renderersFactory)
                    .setAudioAttributes(audioAttributes, true)
                    .setHandleAudioBecomingNoisy(true)
                    .build();
            player = new ForwardingPlayer(rawPlayer) {
                @Override
                public Player.Commands getAvailableCommands() {
                    Player.Commands commands = super.getAvailableCommands();
                    Player.Commands.Builder builder = commands.buildUpon();
                    if (nextEpisode != null) {
                        builder.add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM);
                    } else {
                        builder.remove(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM);
                    }
                    if (prevEpisode != null) {
                        builder.add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM);
                    } else {
                        builder.remove(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM);
                    }
                    return builder.build();
                }

                @Override
                public boolean isCommandAvailable(int command) {
                    if (command == Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM) {
                        return nextEpisode != null;
                    }
                    if (command == Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM) {
                        return prevEpisode != null;
                    }
                    return super.isCommandAvailable(command);
                }

                @Override
                public void seekToNextMediaItem() {
                    if (nextEpisode != null) {
                        loadNewEpisode(nextEpisode);
                    }
                }

                @Override
                public void seekToPreviousMediaItem() {
                    if (prevEpisode != null) {
                        loadNewEpisode(prevEpisode);
                    }
                }
            };
            try {
                mediaSession = new MediaSession.Builder(this, player).build();
            } catch (Exception e) {
                Log.w("PlayerActivity", "Failed to create MediaSession: " + e.getMessage());
            }
            player.addListener(new androidx.media3.common.Player.Listener() {
                @Override
                public void onIsPlayingChanged(boolean isPlaying) {
                    long now = System.currentTimeMillis();
                    if (isPlaying) {
                        if (playStartMs == 0L) {
                            playStartMs = now;
                        }
                    } else if (playStartMs > 0L) {
                        double elapsed = (now - playStartMs) / 1000.0;
                        if (elapsed > 0 && elapsed < 3600) {
                            accumulatedPlaySecs += elapsed;
                        }
                        playStartMs = 0L;
                    }
                }

                @Override
                public void onPlaybackStateChanged(int playbackState) {
                    String stateString;
                    switch (playbackState) {
                        case androidx.media3.common.Player.STATE_IDLE:
                            stateString = "STATE_IDLE";
                            break;
                        case androidx.media3.common.Player.STATE_BUFFERING:
                            stateString = "STATE_BUFFERING";
                            break;
                        case androidx.media3.common.Player.STATE_READY:
                            stateString = "STATE_READY";
                            hideLoading();
                            float speed = wt != null ? wt.speedFor(savedSpeed) : savedSpeed;
                            if (speed > 0 && player != null) {
                                player.setPlaybackSpeed(speed);
                            }
                            if (wt != null) wt.ready();
                            if (selectedSubtitleIndex >= 0) {
                                selectSubtitle(selectedSubtitleIndex, false);
                            } else {
                                selectSubtitle(-1, false);
                            }
                            break;
                        case androidx.media3.common.Player.STATE_ENDED:
                            stateString = "STATE_ENDED";
                            if (autoPlayNextEpisode && nextEpisode != null && !isActivityDead()) {
                                Log.i("PlayerActivity", "Auto-play next episode triggered: EP " + nextEpisode.optDouble("number", 0.0));
                                runOnUiThread(new Runnable() {
                                    @Override
                                    public void run() {
                                        if (isActivityDead()) return;
                                        loadNewEpisode(nextEpisode);
                                    }
                                });
                            }
                            break;
                        default:
                            stateString = "UNKNOWN";
                            break;
                    }
                    Log.d("PlayerActivity", "ExoPlayer playback state changed: " + stateString);
                }

                @Override
                public void onRenderedFirstFrame() {
                    hideLoading();
                }

                @Override
                public void onPositionDiscontinuity(Player.PositionInfo oldPosition, Player.PositionInfo newPosition, int reason) {
                    updateCustomSubtitleCues();
                    if (wt != null && reason == Player.DISCONTINUITY_REASON_SEEK) wt.reportProgress();
                }

                @Override
                public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
                    if (wt != null) wt.reportProgress();
                }

                @Override
                public void onPlaybackParametersChanged(androidx.media3.common.PlaybackParameters params) {
                    if (wt != null) wt.speedChanged(params.speed);
                }

                @Override
                public void onPlayerError(androidx.media3.common.PlaybackException error) {
                    Log.e("PlayerActivity", "ExoPlayer playback error: " + error.getMessage(), error);
                    if (isActivityDead()) return;
                    if (sourcesArray != null && currentSourceIndex + 1 < sourcesArray.length()) {
                        Log.i("PlayerActivity", "Playback error on source " + currentSourceIndex + ", switching to fallback source...");
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                if (isActivityDead()) return;
                                Toast.makeText(PlayerActivity.this, "Stream error, switching to fallback server...", Toast.LENGTH_SHORT).show();
                                switchSource(currentSourceIndex + 1);
                            }
                        });
                    } else {
                        hideLoading();
                    }
                }
            });
            TrackSelectionParameters.Builder tspBuilder = player.getTrackSelectionParameters()
                    .buildUpon()
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, selectedSubtitleIndex == -1);

            if (preferredSubtitleLanguagesList != null && !preferredSubtitleLanguagesList.isEmpty()) {
                List<String> langCodes = new ArrayList<>();
                for (String p : preferredSubtitleLanguagesList) {
                    String pLow = p.toLowerCase().trim();
                    if (pLow.equals("english")) { langCodes.add("en"); langCodes.add("eng"); }
                    else if (pLow.equals("spanish")) { langCodes.add("es"); langCodes.add("spa"); }
                    else if (pLow.equals("french")) { langCodes.add("fr"); langCodes.add("fra"); langCodes.add("fre"); }
                    else if (pLow.equals("german")) { langCodes.add("de"); langCodes.add("deu"); langCodes.add("ger"); }
                    else if (pLow.equals("italian")) { langCodes.add("it"); langCodes.add("ita"); }
                    else if (pLow.equals("portuguese")) { langCodes.add("pt"); langCodes.add("por"); }
                    else if (pLow.equals("russian")) { langCodes.add("ru"); langCodes.add("rus"); }
                    else if (pLow.equals("japanese")) { langCodes.add("ja"); langCodes.add("jpn"); }
                    else if (pLow.equals("chinese")) { langCodes.add("zh"); langCodes.add("chi"); langCodes.add("zho"); }
                    else if (pLow.equals("arabic")) { langCodes.add("ar"); langCodes.add("ara"); }
                    else if (pLow.equals("hindi")) { langCodes.add("hi"); langCodes.add("hin"); }
                    else if (pLow.equals("indonesian")) { langCodes.add("id"); langCodes.add("ind"); }
                    else if (pLow.length() >= 2) { langCodes.add(pLow.substring(0, 2)); }
                }
                if (!langCodes.isEmpty()) {
                    tspBuilder.setPreferredTextLanguages(langCodes.toArray(new String[0]));
                }
            }
            player.setTrackSelectionParameters(tspBuilder.build());
            playerView.setPlayer(player);
            applySubtitleStyle();

            String userAgentString = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
            if (headers.containsKey("User-Agent")) {
                userAgentString = headers.get("User-Agent");
            } else if (headers.containsKey("user-agent")) {
                userAgentString = headers.get("user-agent");
            }

            DataSource.Factory baseDataSourceFactory = new androidx.media3.datasource.DefaultHttpDataSource.Factory()
                    .setUserAgent(userAgentString)
                    .setAllowCrossProtocolRedirects(true)
                    .setConnectTimeoutMs(15000)
                    .setReadTimeoutMs(15000);

            ResolvingDataSource.Factory resolvingFactory =
                    new ResolvingDataSource.Factory(
                            baseDataSourceFactory,
                            new ResolvingDataSource.Resolver() {
                                @Override
                                public DataSpec resolveDataSpec(DataSpec dataSpec) {
                                    if (!headers.isEmpty()) {
                                        Map<String, String> mergedHeaders = new java.util.HashMap<>(dataSpec.httpRequestHeaders);
                                        mergedHeaders.putAll(headers);
                                        return dataSpec.buildUpon()
                                                .setHttpRequestHeaders(mergedHeaders)
                                                .build();
                                    }
                                    return dataSpec;
                                }
                            }
                    );

            // Save stream referer if passed in headers to AppDatabase for Express proxy
            String ref = headers.get("Referer");
            if (ref == null) ref = headers.get("referer");
            if (ref == null) ref = headers.get("Origin");
            if (ref == null) ref = headers.get("origin");
            if (ref != null && videoUrl != null) {
                try {
                    Uri u = Uri.parse(videoUrl);
                    if (u.getHost() != null) {
                        AppDatabase.saveStreamReferer(this, u.getHost(), ref);
                    }
                } catch (Exception ignored) {}
            }

            String playUrl = toProxyUrl(videoUrl, headers);
            Log.d("PlayerActivity", "initializePlayer: videoUrl=" + videoUrl + " -> proxied playUrl=" + playUrl);

            // Wrap with KwikDataSource to strip PNG headers from obfuscated segments and handle M3U8 IV rewriting
            DataSource.Factory kwikFactory = () -> new KwikDataSource(resolvingFactory.createDataSource());

            List<MediaItem.SubtitleConfiguration> subtitleConfigurations = getSubtitleConfigurations();
            boolean isHls = (videoUrl != null && videoUrl.contains(".m3u8")) || (playUrl != null && playUrl.contains("/m3u8"));

            MediaItem.Builder mediaItemBuilder = new MediaItem.Builder()
                    .setUri(Uri.parse(playUrl))
                    .setSubtitleConfigurations(subtitleConfigurations);

            if (isHls) {
                mediaItemBuilder.setMimeType(MimeTypes.APPLICATION_M3U8);
            }

            MediaItem mediaItem = mediaItemBuilder.build();

            MediaSource mediaSource = new DefaultMediaSourceFactory(kwikFactory)
                    .createMediaSource(mediaItem);

            if (isActivityDead()) {
                releasePlayer();
                return;
            }

            rawPlayer.setMediaSource(mediaSource);
            applyResumePosition();
            player.prepare();
            player.play();

            // Set up highlights color bar marker in Seek Timeline
            setupSeekbarHighlights();

            // Start skip checker loop
            skipCheckHandler.removeCallbacks(skipCheckRunnable);
            skipCheckHandler.post(skipCheckRunnable);

        } catch (Exception e) {
            Log.e("PlayerActivity", "Failed to initialize player: " + e.getMessage(), e);
            Toast.makeText(this, "Failed to initialize player: " + e.getMessage(), Toast.LENGTH_SHORT).show();
            finish();
        }
    }

    private String toProxyUrl(String url) {
        return toProxyUrl(url, null);
    }

    private String toProxyUrl(String url, Map<String, String> headers) {
        if (url == null || (!url.startsWith("http://") && !url.startsWith("https://"))) {
            return url;
        }
        if (url.contains("127.0.0.1") || url.contains("localhost")) {
            return url;
        }
        String ref = null;
        if (headers != null) {
            ref = headers.get("Referer");
            if (ref == null) ref = headers.get("referer");
            if (ref == null) ref = headers.get("Origin");
            if (ref == null) ref = headers.get("origin");
        }
        if (ref == null || ref.isEmpty()) {
            try {
                Map<String, String> dbHdrs = AppDatabase.getHeadersForUrl(this, url);
                if (dbHdrs != null) {
                    ref = dbHdrs.get("Referer");
                    if (ref == null) ref = dbHdrs.get("referer");
                    if (ref == null) ref = dbHdrs.get("Origin");
                    if (ref == null) ref = dbHdrs.get("origin");
                }
            } catch (Exception ignored) {}
        }
        if (ref == null || ref.isEmpty()) {
            ref = "https://megaplay.buzz/";
        }
        String base = "http://127.0.0.1:9545/api/stream";
        String refParam = "&referer=" + Uri.encode(ref);
        if (url.contains(".m3u8")) {
            return base + "/m3u8?url=" + Uri.encode(url) + refParam;
        }
        return base + "/segment?url=" + Uri.encode(url) + refParam;
    }

    private String formatSubtitleLabel(String raw, String url, int index) {
        String search = ((raw != null ? raw : "") + " " + (url != null ? url : "")).toLowerCase();
        if (search.contains("english") || search.contains("_eng") || search.contains("-eng") || search.contains(".eng") || search.contains("eng-") || search.contains("eng.")) return "English";
        if (search.contains("spanish") || search.contains("_spa") || search.contains("-spa") || search.contains(".spa") || search.contains("spa-") || search.contains("spa.")) return "Spanish";
        if (search.contains("french") || search.contains("_fre") || search.contains("-fre") || search.contains("fra")) return "French";
        if (search.contains("german") || search.contains("_ger") || search.contains("-ger") || search.contains("deu")) return "German";
        if (search.contains("italian") || search.contains("_ita") || search.contains("-ita")) return "Italian";
        if (search.contains("russian") || search.contains("_rus") || search.contains("-rus")) return "Russian";
        if (search.contains("portuguese") || search.contains("_por") || search.contains("-por") || search.contains("brazilian")) return "Portuguese";
        if (search.contains("indonesian") || search.contains("_ind") || search.contains("-ind")) return "Indonesian";
        if (search.contains("thai") || search.contains("_tha") || search.contains("-tha")) return "Thai";
        if (search.contains("vietnamese") || search.contains("_vie") || search.contains("-vie")) return "Vietnamese";
        if (search.contains("chinese") || search.contains("_chi") || search.contains("-chi") || search.contains("zho")) return "Chinese";
        if (search.contains("japanese") || search.contains("_jpn") || search.contains("-jpn")) return "Japanese";
        if (search.contains("arabic") || search.contains("_ara") || search.contains("-ara")) return "Arabic";

        boolean isHash = raw == null || raw.length() > 20 || raw.contains(".vtt") || raw.contains(".srt");
        if (raw != null && !raw.trim().isEmpty() && !isHash) {
            return raw.substring(0, 1).toUpperCase() + raw.substring(1);
        }
        return "Subtitle " + (index + 1);
    }

    private List<MediaItem.SubtitleConfiguration> getSubtitleConfigurations() {
        List<MediaItem.SubtitleConfiguration> configs = new ArrayList<>();
        if (subtitlesArray != null) {
            for (int i = 0; i < subtitlesArray.length(); i++) {
                try {
                    JSONObject subObj = subtitlesArray.getJSONObject(i);
                    String url = subObj.getString("url");
                    String rawLang = subObj.optString("lang", null);
                    String lang = formatSubtitleLabel(rawLang, url, i);

                    String fullUrl = url;
                    if (fullUrl.startsWith("/")) {
                        fullUrl = "http://127.0.0.1:9545" + fullUrl;
                    } else if (fullUrl.startsWith("http://") || fullUrl.startsWith("https://")) {
                        fullUrl = toProxyUrl(fullUrl);
                    }

                    String mimeType = MimeTypes.TEXT_VTT;
                    String lower = url.toLowerCase();
                    if (lower.contains(".ass") || lower.contains(".ssa")) {
                        mimeType = MimeTypes.TEXT_SSA;
                    } else if (lower.contains(".srt")) {
                        mimeType = MimeTypes.APPLICATION_SUBRIP;
                    } else if (lower.contains(".vtt")) {
                        mimeType = MimeTypes.TEXT_VTT;
                    }

                    // Use unique ID per track to allow precise selection later
                    String trackId = "sub_" + i;
                    MediaItem.SubtitleConfiguration config = new MediaItem.SubtitleConfiguration.Builder(Uri.parse(fullUrl))
                            .setId(trackId)
                            .setMimeType(mimeType)
                            .setLanguage(trackId)
                            .setLabel(lang)
                            .setSelectionFlags(0)
                            .build();
                    configs.add(config);
                } catch (Exception e) {
                    Log.e("PlayerActivity", "Failed parsing subtitle configurations: " + e.getMessage());
                }
            }
        }
        return configs;
    }

    private void setupSeekbarHighlights() {
        if (highlightsOverlayView != null && player != null) {
            highlightsOverlayView.setSkipTimes(skipTimesArray, player.getDuration());
        }
    }

    private void checkSkipIntervals(long currentSecs) {
        if (skipTimesArray == null || skipTimesArray.length() == 0) {
            skipButton.setVisibility(View.GONE);
            return;
        }
        try {
            for (int i = 0; i < skipTimesArray.length(); i++) {
                JSONObject st = skipTimesArray.getJSONObject(i);
                String skipType = st.optString("skip_type", "").toLowerCase();
                JSONObject interval = st.optJSONObject("interval");
                if (interval != null) {
                    double start = interval.optDouble("start_time", 0.0);
                    double end = interval.optDouble("end_time", 0.0);
                    if (currentSecs >= start - 0.2 && currentSecs < end - 0.5) {
                        final double skipTarget = end;
                        boolean isIntro = skipType.contains("op") || skipType.contains("intro");
                        if (autoSkipIntro && isIntro) {
                            if (player != null) {
                                player.seekTo((long) (skipTarget * 1000));
                                skipButton.setVisibility(View.GONE);
                                return;
                            }
                        }
                        skipButton.setContentDescription(isIntro ? "Skip Intro" : "Skip Outro");
                        skipButton.setVisibility(View.VISIBLE);
                        skipButton.setOnClickListener(new View.OnClickListener() {
                            @Override
                            public void onClick(View v) {
                                if (player != null) {
                                    player.seekTo((long) (skipTarget * 1000));
                                    skipButton.setVisibility(View.GONE);
                                }
                            }
                        });
                        return;
                    }
                }
            }
        } catch (Exception e) {
            Log.e("PlayerActivity", "Error checking skip time bounds: " + e.getMessage());
        }
        skipButton.setVisibility(View.GONE);
    }

    private void showServerSelectionDialog() {
        if (sourcesArray == null || sourcesArray.length() == 0) {
            Toast.makeText(this, "No other servers available", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            final String[] items = new String[sourcesArray.length()];
            for (int i = 0; i < sourcesArray.length(); i++) {
                items[i] = sourcesArray.getJSONObject(i).optString("quality", "Source " + (i + 1));
            }

            AlertDialog.Builder builder = new AlertDialog.Builder(this);
            builder.setTitle("Select Server / Quality");
            builder.setSingleChoiceItems(items, currentSourceIndex, new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface dialog, int which) {
                    dialog.dismiss();
                    switchSource(which);
                }
            });
            builder.show();
        } catch (Exception e) {
            Log.e("PlayerActivity", "Failed loading server selector: " + e.getMessage());
        }
    }

    private void switchSource(int index) {
        if (isActivityDead()) return;
        if (sourcesArray == null || index < 0 || index >= sourcesArray.length()) return;
        try {
            currentSourceIndex = index;
            final JSONObject sourceObj = sourcesArray.getJSONObject(index);
            showLoading("Switching to " + sourceObj.optString("quality", "server") + "...");
            boolean isUnresolved = sourceObj.optBoolean("isUnresolved", false) || !sourceObj.has("url") || sourceObj.optString("url", "").isEmpty();

            if (isUnresolved) {
                resolveServerWithFallback(index);
                return;
            }

            final String newUrl = sourceObj.optString("url", "");

            // Extract custom headers
            final Map<String, String> newHeadersMap = new HashMap<>();
            JSONObject hdrs = sourceObj.optJSONObject("headers");
            if (hdrs != null) {
                java.util.Iterator<String> keys = hdrs.keys();
                while (keys.hasNext()) {
                    String key = keys.next();
                    newHeadersMap.put(key, hdrs.getString(key));
                }
            }

            // Sync database headers
            Map<String, String> dbHeaders = AppDatabase.getHeadersForUrl(this, newUrl);
            for (Map.Entry<String, String> entry : dbHeaders.entrySet()) {
                if (!newHeadersMap.containsKey(entry.getKey())) {
                    newHeadersMap.put(entry.getKey(), entry.getValue());
                }
            }

            String webViewCookie = CookieManager.getInstance().getCookie(newUrl);
            if (webViewCookie != null && !webViewCookie.isEmpty()) {
                newHeadersMap.put("Cookie", webViewCookie);
            }

            String userAgentString = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
            if (newHeadersMap.containsKey("User-Agent")) {
                userAgentString = newHeadersMap.get("User-Agent");
            } else if (newHeadersMap.containsKey("user-agent")) {
                userAgentString = newHeadersMap.get("user-agent");
            }

            final Map<String, String> finalHeaders = newHeadersMap;
            final long currentPosition = player.getCurrentPosition();
            String ref = finalHeaders.get("Referer");
            if (ref == null) ref = finalHeaders.get("referer");
            if (ref == null) ref = finalHeaders.get("Origin");
            if (ref == null) ref = finalHeaders.get("origin");
            if (ref != null && newUrl != null) {
                try {
                    Uri u = Uri.parse(newUrl);
                    if (u.getHost() != null) {
                        AppDatabase.saveStreamReferer(this, u.getHost(), ref);
                    }
                } catch (Exception ignored) {}
            }

            String playUrl = toProxyUrl(newUrl, finalHeaders);

            DataSource.Factory baseDataSourceFactory = new androidx.media3.datasource.DefaultHttpDataSource.Factory()
                    .setUserAgent(userAgentString)
                    .setAllowCrossProtocolRedirects(true)
                    .setConnectTimeoutMs(15000)
                    .setReadTimeoutMs(15000);

            ResolvingDataSource.Factory resolvingFactory =
                    new ResolvingDataSource.Factory(
                            baseDataSourceFactory,
                            new ResolvingDataSource.Resolver() {
                                @Override
                                public DataSpec resolveDataSpec(DataSpec dataSpec) {
                                    if (!finalHeaders.isEmpty()) {
                                        Map<String, String> mergedHeaders = new java.util.HashMap<>(dataSpec.httpRequestHeaders);
                                        mergedHeaders.putAll(finalHeaders);
                                        return dataSpec.buildUpon()
                                                .setHttpRequestHeaders(mergedHeaders)
                                                .build();
                                    }
                                    return dataSpec;
                                }
                            }
                    );

            // Wrap with KwikDataSource to strip PNG headers from obfuscated segments
            DataSource.Factory kwikFactory = () -> new KwikDataSource(resolvingFactory.createDataSource());

            List<MediaItem.SubtitleConfiguration> subtitleConfigurations = getSubtitleConfigurations();
            boolean isHls = (newUrl != null && newUrl.contains(".m3u8")) || (playUrl != null && playUrl.contains("/m3u8"));

            MediaItem.Builder mediaItemBuilder = new MediaItem.Builder()
                    .setUri(Uri.parse(playUrl))
                    .setSubtitleConfigurations(subtitleConfigurations);

            if (isHls) {
                mediaItemBuilder.setMimeType(MimeTypes.APPLICATION_M3U8);
            }

            MediaItem mediaItem = mediaItemBuilder.build();

            MediaSource mediaSource = new DefaultMediaSourceFactory(kwikFactory)
                    .createMediaSource(mediaItem);

            if (isActivityDead()) {
                releasePlayer();
                return;
            }

            rawPlayer.setMediaSource(mediaSource);
            player.prepare();
            player.seekTo(currentPosition);
            player.play();

            setupSeekbarHighlights();
            Toast.makeText(this, "Switched server to: " + sourceObj.optString("quality"), Toast.LENGTH_SHORT).show();

        } catch (Exception e) {
            Toast.makeText(this, "Failed to load new server: " + e.getMessage(), Toast.LENGTH_SHORT).show();
        }
    }

    private void showSubtitlesSelectionDialog() {
        showSubtitlesSelectionDialog(null);
    }

    private void showSubtitlesSelectionDialog(final TextView txtSubtitle) {
        if (subtitlesArray == null || subtitlesArray.length() == 0) {
            Toast.makeText(this, "No subtitles available", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            final String[] items = new String[subtitlesArray.length() + 1];
            items[0] = "Subtitles Off";
            for (int i = 0; i < subtitlesArray.length(); i++) {
                JSONObject sObj = subtitlesArray.getJSONObject(i);
                items[i + 1] = formatSubtitleLabel(sObj.optString("lang", null), sObj.optString("url", null), i);
            }

            AlertDialog.Builder builder = new AlertDialog.Builder(this);
            builder.setTitle("Select Subtitles");
            builder.setSingleChoiceItems(items, selectedSubtitleIndex + 1, new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface dialog, int which) {
                    dialog.dismiss();
                    selectSubtitle(which - 1);
                    if (txtSubtitle != null) {
                        if (which == 0) {
                            txtSubtitle.setText("Off");
                        } else {
                            txtSubtitle.setText(items[which]);
                        }
                    }
                }
            });
            builder.show();
        } catch (Exception e) {
            Log.e("PlayerActivity", "Failed loading subtitle selector: " + e.getMessage());
        }
    }

    private void selectSubtitle(int index) {
        selectSubtitle(index, true);
    }

    private void selectSubtitle(int index, boolean showToast) {
        selectedSubtitleIndex = index;
        if (player == null) return;
        if (index == -1) {
            stopCustomCueSync();
            if (playerView != null && playerView.getSubtitleView() != null) {
                playerView.getSubtitleView().setCues(java.util.Collections.emptyList());
            }
            player.setTrackSelectionParameters(
                    player.getTrackSelectionParameters()
                            .buildUpon()
                            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                            .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                            .build()
            );
            if (showToast) {
                Toast.makeText(this, "Subtitles turned off", Toast.LENGTH_SHORT).show();
            }
        } else {
            try {
                String subUrl = "";
                String targetTrackId = "sub_" + index;
                String targetLang = "";
                if (subtitlesArray != null && index >= 0 && index < subtitlesArray.length()) {
                    JSONObject sObj = subtitlesArray.getJSONObject(index);
                    targetLang = sObj.optString("lang", "");
                    subUrl = sObj.optString("url", "");
                }

                if (!subUrl.isEmpty()) {
                    loadSubtitleCues(subUrl);
                    player.setTrackSelectionParameters(
                            player.getTrackSelectionParameters()
                                    .buildUpon()
                                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                                    .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                                    .build()
                    );
                } else {
                    stopCustomCueSync();
                    Tracks currentTracks = player.getCurrentTracks();
                    boolean overrideApplied = false;

                    TrackSelectionParameters.Builder builder = player.getTrackSelectionParameters().buildUpon();
                    builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false);
                    builder.clearOverridesOfType(C.TRACK_TYPE_TEXT);

                    int globalTextTrackIndex = 0;
                    for (Tracks.Group trackGroup : currentTracks.getGroups()) {
                        if (trackGroup.getType() == C.TRACK_TYPE_TEXT) {
                            boolean isCeaGroup = false;
                            for (int i = 0; i < trackGroup.getMediaTrackGroup().length; i++) {
                                Format format = trackGroup.getTrackFormat(i);
                                if (MimeTypes.APPLICATION_CEA608.equals(format.sampleMimeType) ||
                                    MimeTypes.APPLICATION_CEA708.equals(format.sampleMimeType)) {
                                    isCeaGroup = true;
                                    break;
                                }
                            }
                            if (isCeaGroup) {
                                continue;
                            }

                            for (int i = 0; i < trackGroup.getMediaTrackGroup().length; i++) {
                                Format format = trackGroup.getTrackFormat(i);
                                Log.d("PlayerActivity", "Text track candidate: groupIndex=" + i + ", globalIndex=" + globalTextTrackIndex + ", id=" + format.id + ", lang=" + format.language + ", label=" + format.label);

                                boolean isMatch = (format.id != null && format.id.equals(targetTrackId)) ||
                                                  (format.language != null && format.language.equals(targetTrackId)) ||
                                                  (format.label != null && !targetLang.isEmpty() && format.label.equalsIgnoreCase(targetLang)) ||
                                                  (globalTextTrackIndex == index);

                                if (isMatch) {
                                    builder.setOverrideForType(new TrackSelectionOverride(trackGroup.getMediaTrackGroup(), i));
                                    overrideApplied = true;
                                    if (targetLang.isEmpty() && format.label != null) {
                                        targetLang = format.label;
                                    }
                                    Log.d("PlayerActivity", "Matched subtitle track index=" + index + " to group track " + i + " (label=" + format.label + ")");
                                    break;
                                }
                                globalTextTrackIndex++;
                            }
                            if (overrideApplied) {
                                break;
                            }
                        }
                    }

                    player.setTrackSelectionParameters(builder.build());
                }

                String label = targetLang.isEmpty() ? "Subtitles" : targetLang;
                Log.d("PlayerActivity", "selectSubtitle index=" + index + ", label=" + label);
                if (showToast) {
                    Toast.makeText(this, "Subtitles: " + label, Toast.LENGTH_SHORT).show();
                }
            } catch (Exception e) {
                Log.e("PlayerActivity", "Failed selecting subtitle track: " + e.getMessage());
            }
        }
    }

    private boolean isTouchInsideView(View view, MotionEvent event) {
        if (view == null || view.getVisibility() != View.VISIBLE) return false;
        int[] loc = new int[2];
        view.getLocationOnScreen(loc);
        float x = event.getRawX();
        float y = event.getRawY();
        return x >= loc[0] && x <= loc[0] + view.getWidth() &&
               y >= loc[1] && y <= loc[1] + view.getHeight();
    }

    // Touch volume & brightness (vertical) and seek (horizontal) swipe overrides
    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        if (wt != null && wt.ownsTouch(event)) return super.dispatchTouchEvent(event);
        int width = getResources().getDisplayMetrics().widthPixels;
        int height = getResources().getDisplayMetrics().heightPixels;

        if (gestureDetector != null && gestureDetector.onTouchEvent(event)) {
            return true;
        }

        switch (event.getAction()) {
            case MotionEvent.ACTION_DOWN:
                startX = event.getX();
                startY = event.getY();
                isDragging = false;
                isHorizontalDrag = false;
                accumulatedSeekSecs = 0;
                isLeft = startX < (width / 2f);
                if (player != null) {
                    seekStartPositionMs = player.getCurrentPosition();
                }
                break;

            case MotionEvent.ACTION_MOVE:
                float dx = Math.abs(event.getX() - startX);
                float dy = Math.abs(event.getY() - startY);

                // Determine gesture direction on first significant movement
                if (!isDragging && !isHorizontalDrag) {
                    if (dy > TOUCH_SLOP && dy > dx) {
                        // Vertical drag → volume / brightness
                        isDragging = true;
                        if (isLeft) {
                            AudioManager audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
                            startVal = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
                        } else {
                            float brightness = getWindow().getAttributes().screenBrightness;
                            if (brightness < 0) {
                                try {
                                    brightness = Settings.System.getInt(getContentResolver(), Settings.System.SCREEN_BRIGHTNESS) / 255f;
                                } catch (Exception e) {
                                    brightness = 0.5f;
                                }
                            }
                            startVal = brightness;
                        }
                    } else if (dx > TOUCH_SLOP && dx > dy) {
                        // Horizontal drag → seek
                        isHorizontalDrag = true;
                    }
                }

                if (isDragging) {
                    float deltaY = startY - event.getY();
                    float percentChange = deltaY / height;

                    if (isLeft) {
                        AudioManager audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
                        int maxVol = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                        int newVol = (int) (startVal + (percentChange * maxVol));
                        newVol = Math.max(0, Math.min(maxVol, newVol));
                        audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, newVol, 0);
                        showHudOverlay((int) ((newVol / (float) maxVol) * 100) + "%", R.drawable.ic_volume);
                    } else {
                        float newBrightness = startVal + percentChange;
                        newBrightness = Math.max(0.01f, Math.min(1.0f, newBrightness));
                        WindowManager.LayoutParams lp = getWindow().getAttributes();
                        lp.screenBrightness = newBrightness;
                        getWindow().setAttributes(lp);
                        showHudOverlay((int) (newBrightness * 100) + "%", R.drawable.ic_brightness);
                    }
                    return true;
                }

                if (isHorizontalDrag && player != null) {
                    float deltaX = event.getX() - startX;
                    // Scale: full screen width swipe = 90 seconds of seek
                    float seekScale = 90f;
                    accumulatedSeekSecs = (int) ((deltaX / width) * seekScale);

                    // Clamp so we don't seek past start or end
                    long duration = player.getDuration();
                    if (duration > 0) {
                        long targetMs = seekStartPositionMs + (accumulatedSeekSecs * 1000L);
                        if (targetMs < 0) {
                            accumulatedSeekSecs = (int) (-(seekStartPositionMs / 1000));
                        } else if (targetMs > duration) {
                            accumulatedSeekSecs = (int) ((duration - seekStartPositionMs) / 1000);
                        }
                    }

                    if (accumulatedSeekSecs != 0) {
                        String prefix = accumulatedSeekSecs > 0 ? "+" : "";
                        int icon = accumulatedSeekSecs > 0 ? R.drawable.ic_forward : R.drawable.ic_rewind;
                        showHudOverlay(prefix + accumulatedSeekSecs + "s", icon);
                    }
                    return true;
                }
                break;

            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                if (isDragging) {
                    isDragging = false;
                    hudHandler.removeCallbacks(hudRunnable);
                    hudHandler.postDelayed(hudRunnable, 800);
                    return true;
                }
                if (isHorizontalDrag) {
                    isHorizontalDrag = false;
                    // Apply the accumulated seek on finger lift
                    if (player != null && accumulatedSeekSecs != 0) {
                        long targetMs = seekStartPositionMs + (accumulatedSeekSecs * 1000L);
                        long duration = player.getDuration();
                        if (duration > 0) {
                            targetMs = Math.max(0, Math.min(targetMs, duration));
                        }
                        player.seekTo(targetMs);
                    }
                    accumulatedSeekSecs = 0;
                    hudHandler.removeCallbacks(hudRunnable);
                    hudHandler.postDelayed(hudRunnable, 800);
                    return true;
                }
                break;
        }
        return super.dispatchTouchEvent(event);
    }

    private Dialog settingsSheetDialog;

    private void showCustomSettingsDialog() {
        if (settingsSheetDialog != null && settingsSheetDialog.isShowing()) {
            settingsSheetDialog.dismiss();
        }

        settingsSheetDialog = new Dialog(this);
        settingsSheetDialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        settingsSheetDialog.setContentView(R.layout.player_settings_sheet);

        Window window = settingsSheetDialog.getWindow();
        if (window != null) {
            int width = (int) (320 * getResources().getDisplayMetrics().density);
            window.setLayout(width, ViewGroup.LayoutParams.MATCH_PARENT);
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            window.setGravity(Gravity.RIGHT);
            window.setWindowAnimations(android.R.style.Animation_InputMethod);
            
            // Immersive full screen for settings dialog
            window.setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN, WindowManager.LayoutParams.FLAG_FULLSCREEN);
            window.getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            );
        }

        // Layout menus
        final View layoutMainMenu = settingsSheetDialog.findViewById(R.id.layout_main_menu);
        final View layoutSpeedMenu = settingsSheetDialog.findViewById(R.id.layout_speed_menu);
        final View layoutSubtitlesMenu = settingsSheetDialog.findViewById(R.id.layout_subtitles_menu);
        final View layoutServerMenu = settingsSheetDialog.findViewById(R.id.layout_server_menu);
        final View layoutQualityMenu = settingsSheetDialog.findViewById(R.id.layout_quality_menu);

        // Server text
        final TextView txtServer = settingsSheetDialog.findViewById(R.id.txt_current_server);
        if (txtServer != null) {
            if (sourcesArray != null && currentSourceIndex >= 0 && currentSourceIndex < sourcesArray.length()) {
                try {
                    txtServer.setText(getServerLabel(sourcesArray.getJSONObject(currentSourceIndex), currentSourceIndex));
                } catch (Exception e) {
                    txtServer.setText("Default");
                }
            } else {
                txtServer.setText("Default");
            }
        }

        // Quality text
        final TextView txtQuality = settingsSheetDialog.findViewById(R.id.txt_current_quality);

        // Speed text
        final TextView txtSpeed = settingsSheetDialog.findViewById(R.id.txt_current_speed);
        float currentSpeed = 1.0f;
        if (player != null) {
            currentSpeed = player.getPlaybackParameters().speed;
        }
        if (txtSpeed != null) {
            txtSpeed.setText(currentSpeed == 1.0f ? "Normal (1.0x)" : String.format("%.2fx", currentSpeed));
        }

        // Subtitles text
        final TextView txtSubtitle = settingsSheetDialog.findViewById(R.id.txt_current_subtitle);
        if (txtSubtitle != null) {
            if (selectedSubtitleIndex == -1 || subtitlesArray == null || subtitlesArray.length() == 0) {
                txtSubtitle.setText("Off");
            } else {
                try {
                    txtSubtitle.setText(subtitlesArray.getJSONObject(selectedSubtitleIndex).optString("lang", "On"));
                } catch (Exception e) {
                    txtSubtitle.setText("On");
                }
            }
        }

        // Containers
        final LinearLayout containerSpeed = settingsSheetDialog.findViewById(R.id.container_speed_options);
        final LinearLayout containerSubtitles = settingsSheetDialog.findViewById(R.id.container_subtitles_options);
        final LinearLayout containerServer = settingsSheetDialog.findViewById(R.id.container_server_options);
        final LinearLayout containerQuality = settingsSheetDialog.findViewById(R.id.container_quality_options);

        // Pre-populate Quality text
        populateQualityOptions(containerQuality, txtQuality);

        // Server row click
        View rowServer = settingsSheetDialog.findViewById(R.id.row_server);
        if (rowServer != null) {
            rowServer.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    if (layoutMainMenu != null) layoutMainMenu.setVisibility(View.GONE);
                    if (layoutServerMenu != null) layoutServerMenu.setVisibility(View.VISIBLE);
                    populateServerOptions(containerServer, txtServer);
                }
            });
        }

        // Quality row click
        View rowQuality = settingsSheetDialog.findViewById(R.id.row_quality);
        if (rowQuality != null) {
            rowQuality.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    if (layoutMainMenu != null) layoutMainMenu.setVisibility(View.GONE);
                    if (layoutQualityMenu != null) layoutQualityMenu.setVisibility(View.VISIBLE);
                    populateQualityOptions(containerQuality, txtQuality);
                }
            });
        }

        // Setup row click listeners
        View rowSpeed = settingsSheetDialog.findViewById(R.id.row_speed);
        if (rowSpeed != null) {
            rowSpeed.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    if (layoutMainMenu != null) layoutMainMenu.setVisibility(View.GONE);
                    if (layoutSpeedMenu != null) layoutSpeedMenu.setVisibility(View.VISIBLE);
                    populateSpeedOptions(containerSpeed, txtSpeed);
                }
            });
        }

        View rowSubtitles = settingsSheetDialog.findViewById(R.id.row_subtitles);
        if (rowSubtitles != null) {
            rowSubtitles.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    if (layoutMainMenu != null) layoutMainMenu.setVisibility(View.GONE);
                    if (layoutSubtitlesMenu != null) layoutSubtitlesMenu.setVisibility(View.VISIBLE);
                    populateSubtitlesOptions(containerSubtitles, txtSubtitle);
                }
            });
        }

        // Setup back buttons
        View btnBackServer = settingsSheetDialog.findViewById(R.id.btn_back_server);
        if (btnBackServer != null) {
            btnBackServer.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    if (layoutServerMenu != null) layoutServerMenu.setVisibility(View.GONE);
                    if (layoutMainMenu != null) layoutMainMenu.setVisibility(View.VISIBLE);
                }
            });
        }

        View btnBackQuality = settingsSheetDialog.findViewById(R.id.btn_back_quality);
        if (btnBackQuality != null) {
            btnBackQuality.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    if (layoutQualityMenu != null) layoutQualityMenu.setVisibility(View.GONE);
                    if (layoutMainMenu != null) layoutMainMenu.setVisibility(View.VISIBLE);
                }
            });
        }

        View btnBackSpeed = settingsSheetDialog.findViewById(R.id.btn_back_speed);
        if (btnBackSpeed != null) {
            btnBackSpeed.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    if (layoutSpeedMenu != null) layoutSpeedMenu.setVisibility(View.GONE);
                    if (layoutMainMenu != null) layoutMainMenu.setVisibility(View.VISIBLE);
                }
            });
        }

        View btnBackSubtitles = settingsSheetDialog.findViewById(R.id.btn_back_subtitles);
        if (btnBackSubtitles != null) {
            btnBackSubtitles.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    if (layoutSubtitlesMenu != null) layoutSubtitlesMenu.setVisibility(View.GONE);
                    if (layoutMainMenu != null) layoutMainMenu.setVisibility(View.VISIBLE);
                }
            });
        }

        settingsSheetDialog.show();
    }

    private View createOptionRow(String title, boolean isSelected, View.OnClickListener onClickListener) {
        LinearLayout row = new LinearLayout(this);
        row.setLayoutParams(new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                (int) (48 * getResources().getDisplayMetrics().density)
        ));
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(
                (int) (12 * getResources().getDisplayMetrics().density), 0,
                (int) (12 * getResources().getDisplayMetrics().density), 0
        );

        row.setBackgroundResource(R.drawable.ripple_white);
        row.setClickable(true);
        row.setFocusable(true);

        TextView textView = new TextView(this);
        LinearLayout.LayoutParams textParams = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1.0f);
        textView.setLayoutParams(textParams);
        textView.setText(title);
        textView.setTextColor(isSelected ? 0xFF3B82F6 : 0xFFFFFFFF);
        textView.setTextSize(15);
        if (isSelected) {
            textView.setTypeface(null, Typeface.BOLD);
        }
        row.addView(textView);

        if (isSelected) {
            ImageView checkIcon = new ImageView(this);
            LinearLayout.LayoutParams checkParams = new LinearLayout.LayoutParams(
                    (int) (20 * getResources().getDisplayMetrics().density),
                    (int) (20 * getResources().getDisplayMetrics().density)
            );
            checkIcon.setLayoutParams(checkParams);
            checkIcon.setImageResource(R.drawable.ic_check);
            checkIcon.setColorFilter(0xFF3B82F6);
            row.addView(checkIcon);
        }

        row.setOnClickListener(onClickListener);
        return row;
    }

    private void populateSpeedOptions(final LinearLayout container, final TextView txtSpeed) {
        if (container == null) return;
        container.removeAllViews();

        final float[] speeds = {0.25f, 0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 1.75f, 2.0f};
        final String[] speedLabels = {"0.25x", "0.5x", "0.75x", "Normal (1.0x)", "1.25x", "1.5x", "1.75x", "2.0x"};

        float currentSpeed = 1.0f;
        if (player != null) {
            currentSpeed = player.getPlaybackParameters().speed;
        }

        for (int i = 0; i < speeds.length; i++) {
            final float speed = speeds[i];
            String label = speedLabels[i];
            boolean isSelected = Math.abs(speed - currentSpeed) < 0.05f;

            View row = createOptionRow(label, isSelected, new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    if (player != null) {
                        player.setPlaybackSpeed(speed);
                        savedSpeed = speed;
                        saveSetting("playerSpeed", speed);
                        if (txtSpeed != null) {
                            txtSpeed.setText(speed == 1.0f ? "Normal (1.0x)" : String.format("%.2fx", speed));
                        }
                    }
                    populateSpeedOptions(container, txtSpeed);
                }
            });
            container.addView(row);
        }
    }

    private TextView createPillButton(String text, View.OnClickListener onClickListener) {
        float density = getResources().getDisplayMetrics().density;
        TextView btn = new TextView(this);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, (int) (38 * density), 1.0f);
        lp.setMargins((int) (4 * density), 0, (int) (4 * density), 0);
        btn.setLayoutParams(lp);
        btn.setText(text);
        btn.setTextColor(0xFFFFFFFF);
        btn.setTextSize(13);
        btn.setTypeface(null, Typeface.BOLD);
        btn.setGravity(Gravity.CENTER);
        btn.setBackgroundResource(R.drawable.bg_pill_button);
        btn.setClickable(true);
        btn.setFocusable(true);
        btn.setOnClickListener(onClickListener);
        return btn;
    }

    private void populateSubtitlesOptions(final LinearLayout container, final TextView txtSubtitle) {
        if (container == null) return;
        container.removeAllViews();

        float density = getResources().getDisplayMetrics().density;

        // 1. Subtitle Delay / Sync Card
        LinearLayout delayCard = new LinearLayout(this);
        delayCard.setOrientation(LinearLayout.VERTICAL);
        delayCard.setPadding((int) (14 * density), (int) (12 * density), (int) (14 * density), (int) (12 * density));
        LinearLayout.LayoutParams cardParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        cardParams.setMargins(0, 0, 0, (int) (12 * density));
        delayCard.setLayoutParams(cardParams);
        delayCard.setBackgroundColor(0xFF1E1E1E);

        LinearLayout delayHeader = new LinearLayout(this);
        delayHeader.setOrientation(LinearLayout.HORIZONTAL);
        delayHeader.setGravity(Gravity.CENTER_VERTICAL);
        delayHeader.setLayoutParams(new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        ));

        TextView delayTitle = new TextView(this);
        delayTitle.setText("Subtitle Delay / Sync");
        delayTitle.setTextColor(0xFFFFFFFF);
        delayTitle.setTextSize(14);
        delayTitle.setTypeface(null, Typeface.BOLD);
        delayTitle.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1.0f));
        delayHeader.addView(delayTitle);

        final TextView txtDelayVal = new TextView(this);
        txtDelayVal.setText(String.format(java.util.Locale.US, "%+.1fs", subtitleDelayMs / 1000.0f));
        txtDelayVal.setTextColor(0xFF3B82F6);
        txtDelayVal.setTextSize(14);
        txtDelayVal.setTypeface(null, Typeface.BOLD);
        delayHeader.addView(txtDelayVal);
        delayCard.addView(delayHeader);

        LinearLayout delayButtons = new LinearLayout(this);
        delayButtons.setOrientation(LinearLayout.HORIZONTAL);
        delayButtons.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams btnRowParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        btnRowParams.setMargins(0, (int) (10 * density), 0, 0);
        delayButtons.setLayoutParams(btnRowParams);

        TextView btnMinus = createPillButton("-0.1s", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                subtitleDelayMs -= 100;
                txtDelayVal.setText(String.format(java.util.Locale.US, "%+.1fs", subtitleDelayMs / 1000.0f));
                updateCustomSubtitleCues();
            }
        });
        TextView btnReset = createPillButton("Reset (0.0s)", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                subtitleDelayMs = 0;
                txtDelayVal.setText("0.0s");
                updateCustomSubtitleCues();
            }
        });
        TextView btnPlus = createPillButton("+0.1s", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                subtitleDelayMs += 100;
                txtDelayVal.setText(String.format(java.util.Locale.US, "%+.1fs", subtitleDelayMs / 1000.0f));
                updateCustomSubtitleCues();
            }
        });

        delayButtons.addView(btnMinus);
        delayButtons.addView(btnReset);
        delayButtons.addView(btnPlus);
        delayCard.addView(delayButtons);
        container.addView(delayCard);

        // 2. Subtitle Size Card
        LinearLayout sizeCard = new LinearLayout(this);
        sizeCard.setOrientation(LinearLayout.VERTICAL);
        sizeCard.setPadding((int) (14 * density), (int) (12 * density), (int) (14 * density), (int) (12 * density));
        LinearLayout.LayoutParams sizeCardParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        sizeCardParams.setMargins(0, 0, 0, (int) (16 * density));
        sizeCard.setLayoutParams(sizeCardParams);
        sizeCard.setBackgroundColor(0xFF1E1E1E);

        LinearLayout sizeHeader = new LinearLayout(this);
        sizeHeader.setOrientation(LinearLayout.HORIZONTAL);
        sizeHeader.setGravity(Gravity.CENTER_VERTICAL);
        sizeHeader.setLayoutParams(new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        ));

        TextView sizeTitle = new TextView(this);
        sizeTitle.setText("Subtitle Font Size");
        sizeTitle.setTextColor(0xFFFFFFFF);
        sizeTitle.setTextSize(14);
        sizeTitle.setTypeface(null, Typeface.BOLD);
        sizeTitle.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1.0f));
        sizeHeader.addView(sizeTitle);

        final TextView txtSizeVal = new TextView(this);
        txtSizeVal.setText(String.format(java.util.Locale.US, "%.0fsp", subFontSizeSp));
        txtSizeVal.setTextColor(0xFF3B82F6);
        txtSizeVal.setTextSize(14);
        txtSizeVal.setTypeface(null, Typeface.BOLD);
        sizeHeader.addView(txtSizeVal);
        sizeCard.addView(sizeHeader);

        LinearLayout sizeButtons = new LinearLayout(this);
        sizeButtons.setOrientation(LinearLayout.HORIZONTAL);
        sizeButtons.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams sizeBtnRowParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        sizeBtnRowParams.setMargins(0, (int) (10 * density), 0, 0);
        sizeButtons.setLayoutParams(sizeBtnRowParams);

        TextView btnSizeMinus = createPillButton("− Smaller", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                subFontSizeSp = Math.max(12f, subFontSizeSp - 2f);
                txtSizeVal.setText(String.format(java.util.Locale.US, "%.0fsp", subFontSizeSp));
                saveSetting("subFontSizeSp", subFontSizeSp);
                applySubtitleStyle();
            }
        });
        TextView btnSizePlus = createPillButton("+ Larger", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                subFontSizeSp = Math.min(44f, subFontSizeSp + 2f);
                txtSizeVal.setText(String.format(java.util.Locale.US, "%.0fsp", subFontSizeSp));
                saveSetting("subFontSizeSp", subFontSizeSp);
                applySubtitleStyle();
            }
        });

        sizeButtons.addView(btnSizeMinus);
        sizeButtons.addView(btnSizePlus);
        sizeCard.addView(sizeButtons);
        container.addView(sizeCard);

        // 3. Section Header: AVAILABLE TRACKS
        TextView tracksHeader = new TextView(this);
        tracksHeader.setText("AVAILABLE TRACKS");
        tracksHeader.setTextColor(0x88FFFFFF);
        tracksHeader.setTextSize(12);
        tracksHeader.setTypeface(null, Typeface.BOLD);
        tracksHeader.setPadding((int) (4 * density), (int) (6 * density), (int) (4 * density), (int) (8 * density));
        container.addView(tracksHeader);

        // 4. "Subtitles Off" row
        boolean isOffSelected = selectedSubtitleIndex == -1;
        View offRow = createOptionRow("Subtitles Off", isOffSelected, new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                selectSubtitle(-1);
                if (txtSubtitle != null) txtSubtitle.setText("Off");
                populateSubtitlesOptions(container, txtSubtitle);
            }
        });
        container.addView(offRow);

        // 5. Track rows: external (subtitlesArray) or embedded tracks
        if (subtitlesArray != null && subtitlesArray.length() > 0) {
            for (int i = 0; i < subtitlesArray.length(); i++) {
                final int index = i;
                String lang = "";
                try {
                    lang = subtitlesArray.getJSONObject(i).optString("lang", "Language " + (i + 1));
                } catch (Exception e) {
                    lang = "Language " + (i + 1);
                }
                final String finalLang = lang;
                boolean isSelected = selectedSubtitleIndex == index;

                View row = createOptionRow(lang, isSelected, new View.OnClickListener() {
                    @Override
                    public void onClick(View v) {
                        selectSubtitle(index);
                        if (txtSubtitle != null) txtSubtitle.setText(finalLang);
                        populateSubtitlesOptions(container, txtSubtitle);
                    }
                });
                container.addView(row);
            }
        } else if (player != null) {
            Tracks currentTracks = player.getCurrentTracks();
            int embeddedCount = 0;
            for (Tracks.Group trackGroup : currentTracks.getGroups()) {
                if (trackGroup.getType() == C.TRACK_TYPE_TEXT) {
                    for (int i = 0; i < trackGroup.getMediaTrackGroup().length; i++) {
                        Format format = trackGroup.getTrackFormat(i);
                        if (MimeTypes.APPLICATION_CEA608.equals(format.sampleMimeType) ||
                            MimeTypes.APPLICATION_CEA708.equals(format.sampleMimeType)) {
                            continue;
                        }
                        final int index = embeddedCount;
                        String label = format.label != null && !format.label.isEmpty()
                                ? format.label
                                : (format.language != null && !format.language.isEmpty() ? format.language : "Track " + (embeddedCount + 1));
                        final String finalLabel = label;
                        boolean isSelected = selectedSubtitleIndex == index;

                        View row = createOptionRow(label, isSelected, new View.OnClickListener() {
                            @Override
                            public void onClick(View v) {
                                selectSubtitle(index);
                                if (txtSubtitle != null) txtSubtitle.setText(finalLabel);
                                populateSubtitlesOptions(container, txtSubtitle);
                            }
                        });
                        container.addView(row);
                        embeddedCount++;
                    }
                }
            }
            if (embeddedCount == 0) {
                TextView noSubText = new TextView(this);
                noSubText.setText("No subtitle tracks found in video");
                noSubText.setTextColor(0x88FFFFFF);
                noSubText.setPadding(20, 20, 20, 20);
                container.addView(noSubText);
            }
        }
    }

    public static class QualityItem {
        public String label;
        public int height;
        public int trackIndex;
        public boolean isAuto;
        public boolean isSelected;

        public QualityItem(String label, boolean isAuto) {
            this.label = label;
            this.isAuto = isAuto;
        }
    }

    private boolean isResolutionOnly(String text) {
        if (text == null) return false;
        String lower = text.trim().toLowerCase();
        return lower.matches("^(auto|\\d{3,4}p?|hd|sd)$");
    }

    private String getServerLabel(JSONObject sourceObj, int index) {
        if (downloaded) {
            return "Local";
        }
        if (sourceObj == null) return "Server " + (index + 1);

        String server = sourceObj.optString("server", sourceObj.optString("provider", ""));
        String quality = sourceObj.optString("quality", "");

        if (!server.isEmpty()) {
            if (server.equalsIgnoreCase("Local")) return "Local";
            if (!quality.isEmpty() && !isResolutionOnly(quality)) {
                return server + " (" + quality + ")";
            }
            return server;
        }

        if (!quality.isEmpty()) {
            if (isResolutionOnly(quality)) {
                String prov = provider != null && !provider.isEmpty()
                        ? provider.substring(0, 1).toUpperCase() + provider.substring(1)
                        : "Server";
                return prov + " " + (index + 1) + " (" + quality + ")";
            }
            return quality;
        }

        return "Server " + (index + 1);
    }

    private List<QualityItem> getExoPlayerQualityOptions() {
        List<QualityItem> list = new ArrayList<>();
        QualityItem autoItem = new QualityItem("Auto", true);

        if (player == null) {
            autoItem.isSelected = true;
            list.add(autoItem);
            return list;
        }

        TrackSelectionParameters params = player.getTrackSelectionParameters();
        boolean hasVideoOverride = false;
        int selectedHeight = -1;

        for (TrackSelectionOverride override : params.overrides.values()) {
            if (override.getType() == C.TRACK_TYPE_VIDEO && !override.trackIndices.isEmpty()) {
                hasVideoOverride = true;
                Format fmt = override.mediaTrackGroup.getFormat(override.trackIndices.get(0));
                selectedHeight = fmt.height;
                break;
            }
        }

        Tracks currentTracks = player.getCurrentTracks();
        for (Tracks.Group trackGroup : currentTracks.getGroups()) {
            if (trackGroup.getType() == C.TRACK_TYPE_VIDEO) {
                for (int i = 0; i < trackGroup.getMediaTrackGroup().length; i++) {
                    Format format = trackGroup.getTrackFormat(i);
                    int h = format.height;
                    if (h > 0) {
                        String qlabel = h + "p";
                        QualityItem item = new QualityItem(qlabel, false);
                        item.height = format.height;
                        item.trackIndex = i;
                        item.isSelected = hasVideoOverride && (format.height == selectedHeight);

                        boolean dup = false;
                        for (QualityItem existing : list) {
                            if (existing.height == h) {
                                dup = true;
                                if (item.isSelected) existing.isSelected = true;
                                break;
                            }
                        }
                        if (!dup) {
                            list.add(item);
                        }
                    }
                }
            }
        }

        Collections.sort(list, new Comparator<QualityItem>() {
            @Override
            public int compare(QualityItem o1, QualityItem o2) {
                return Integer.compare(o2.height, o1.height);
            }
        });

        autoItem.isSelected = !hasVideoOverride;
        list.add(0, autoItem);
        return list;
    }

    private void selectExoPlayerQuality(QualityItem item) {
        if (player == null) return;

        if (item.isAuto) {
            player.setTrackSelectionParameters(
                player.getTrackSelectionParameters()
                    .buildUpon()
                    .clearOverridesOfType(C.TRACK_TYPE_VIDEO)
                    .setMaxVideoSize(Integer.MAX_VALUE, Integer.MAX_VALUE)
                    .build()
            );
            Toast.makeText(this, "Quality set to Auto", Toast.LENGTH_SHORT).show();
        } else {
            Tracks currentTracks = player.getCurrentTracks();
            TrackSelectionParameters.Builder builder = player.getTrackSelectionParameters().buildUpon();
            builder.clearOverridesOfType(C.TRACK_TYPE_VIDEO);

            boolean overrideApplied = false;
            for (Tracks.Group trackGroup : currentTracks.getGroups()) {
                if (trackGroup.getType() == C.TRACK_TYPE_VIDEO) {
                    for (int i = 0; i < trackGroup.getMediaTrackGroup().length; i++) {
                        Format format = trackGroup.getTrackFormat(i);
                        if (format.height == item.height) {
                            builder.setOverrideForType(new TrackSelectionOverride(trackGroup.getMediaTrackGroup(), i));
                            overrideApplied = true;
                            break;
                        }
                    }
                }
            }
            if (overrideApplied) {
                player.setTrackSelectionParameters(builder.build());
                Toast.makeText(this, "Quality locked to " + item.label, Toast.LENGTH_SHORT).show();
            } else {
                Toast.makeText(this, "Quality " + item.label + " unavailable", Toast.LENGTH_SHORT).show();
            }
        }
    }

    private void populateQualityOptions(final LinearLayout container, final TextView txtQuality) {
        if (container == null) return;
        container.removeAllViews();

        // Check if the current source has an embedded qualities array (e.g. from pahe scraper)
        JSONArray sourceQualities = null;
        String currentQualityName = "";
        try {
            if (sourcesArray != null && currentSourceIndex >= 0 && currentSourceIndex < sourcesArray.length()) {
                JSONObject currentSource = sourcesArray.getJSONObject(currentSourceIndex);
                sourceQualities = currentSource.optJSONArray("qualities");
                currentQualityName = currentSource.optString("quality", "");
            }
        } catch (Exception e) {
            sourceQualities = null;
        }

        if (sourceQualities != null && sourceQualities.length() > 1) {
            // Use embedded qualities from the source (pahe-style: each quality has its own URL)
            String currentUrl = currentVideoUrl;
            for (int i = 0; i < sourceQualities.length(); i++) {
                try {
                    final JSONObject qObj = sourceQualities.getJSONObject(i);
                    final String qUrl = qObj.getString("url");
                    String qLabel = qObj.optString("quality", "Source " + (i + 1));
                    boolean isSelected = (!currentQualityName.isEmpty() && currentQualityName.equalsIgnoreCase(qLabel))
                            || qUrl.equals(currentUrl)
                            || (currentUrl != null && currentUrl.contains(qUrl));

                    if (isSelected && txtQuality != null) {
                        txtQuality.setText(qLabel);
                    }

                    View row = createOptionRow(qLabel, isSelected, new View.OnClickListener() {
                        @Override
                        public void onClick(View v) {
                            if (settingsSheetDialog != null) settingsSheetDialog.dismiss();
                            switchQualityByUrl(qUrl, qObj.optString("quality", ""));
                        }
                    });
                    container.addView(row);
                } catch (Exception e) {
                    Log.e("PlayerActivity", "Error reading quality entry: " + e.getMessage());
                }
            }
        } else {
            // Fall back to ExoPlayer track-based quality (HLS master playlists)
            List<QualityItem> exoQualities = getExoPlayerQualityOptions();

            if (exoQualities.size() > 1) {
                String activeQualityLabel = "Auto";
                for (final QualityItem item : exoQualities) {
                    if (item.isSelected) {
                        activeQualityLabel = item.label;
                    }
                    View row = createOptionRow(item.label + (item.isAuto ? " (Recommended)" : ""), item.isSelected, new View.OnClickListener() {
                        @Override
                        public void onClick(View v) {
                            selectExoPlayerQuality(item);
                            if (txtQuality != null) txtQuality.setText(item.label);
                            populateQualityOptions(container, txtQuality);
                        }
                    });
                    container.addView(row);
                }
                if (txtQuality != null) txtQuality.setText(activeQualityLabel);
            } else {
                TextView noQual = new TextView(this);
                noQual.setText("Auto (Default)");
                noQual.setTextColor(0x88FFFFFF);
                noQual.setPadding(20, 20, 20, 20);
                container.addView(noQual);
            }
        }
    }

    private void switchQualityByUrl(String newUrl, String qualityLabel) {
        if (newUrl == null || newUrl.equals(currentVideoUrl)) return;

        // Update the URL on the current source object so subsequent switches remember
        try {
            if (sourcesArray != null && currentSourceIndex >= 0 && currentSourceIndex < sourcesArray.length()) {
                JSONObject currentSource = sourcesArray.getJSONObject(currentSourceIndex);
                currentSource.put("url", newUrl);
                currentSource.put("quality", qualityLabel);
            }
        } catch (Exception e) {
            Log.e("PlayerActivity", "Error updating source quality: " + e.getMessage());
        }

        // Reuse the existing switchSource logic to reload the player with the new URL
        switchSource(currentSourceIndex);
        Toast.makeText(this, "Quality set to " + qualityLabel, Toast.LENGTH_SHORT).show();
    }

    private void populateServerOptions(final LinearLayout container, final TextView txtServer) {
        if (container == null) return;
        container.removeAllViews();

        if (sourcesArray == null || sourcesArray.length() == 0) {
            TextView noSrc = new TextView(this);
            noSrc.setText("No servers available");
            noSrc.setTextColor(0x88FFFFFF);
            noSrc.setPadding(20, 20, 20, 20);
            container.addView(noSrc);
            return;
        }

        for (int i = 0; i < sourcesArray.length(); i++) {
            final int index = i;
            String label = "";
            try {
                label = getServerLabel(sourcesArray.getJSONObject(i), i);
            } catch (Exception e) {
                label = "Server " + (i + 1);
            }
            boolean isSelected = currentSourceIndex == index;

            View row = createOptionRow(label, isSelected, new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    if (settingsSheetDialog != null) settingsSheetDialog.dismiss();
                    switchSource(index);
                }
            });
            container.addView(row);
        }
    }

    private void showLoading(final String message) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (loadingLayout != null) {
                    if (loadingTextView != null) {
                        loadingTextView.setText(message != null ? message : "Loading...");
                    }
                    loadingLayout.setVisibility(View.VISIBLE);
                    loadingLayout.bringToFront();
                }
            }
        });
    }

    private void hideLoading() {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (loadingLayout != null) {
                    loadingLayout.setVisibility(View.GONE);
                }
            }
        });
    }

    private void showHudOverlay(String text) {
        showHudOverlay(text, 0);
    }

    private void showHudOverlay(String text, int iconResId) {
        hudTextView.setText(text);
        if (iconResId != 0) {
            hudTextView.setCompoundDrawablesWithIntrinsicBounds(iconResId, 0, 0, 0);
            hudTextView.setCompoundDrawablePadding(20);
        } else {
            hudTextView.setCompoundDrawablesWithIntrinsicBounds(0, 0, 0, 0);
        }
        hudTextView.setVisibility(View.VISIBLE);
        hudHandler.removeCallbacks(hudRunnable);
    }

    private void reportProgress() {
        if (player == null || animeId == null || animeId.isEmpty()) return;
        final long currentPosition = player.getCurrentPosition();
        final long duration = player.getDuration();
        if (duration <= 0) return;

        final double currentSecs = currentPosition / 1000.0;
        final double durationSecs = duration / 1000.0;

        long now = System.currentTimeMillis();
        if (playStartMs > 0L) {
            double elapsed = (now - playStartMs) / 1000.0;
            if (elapsed > 0 && elapsed < 3600) {
                accumulatedPlaySecs += elapsed;
            }
            playStartMs = player.isPlaying() ? now : 0L;
        }
        final double timeSpentSecs = accumulatedPlaySecs;
        accumulatedPlaySecs = 0.0;

        Executors.newSingleThreadExecutor().execute(new Runnable() {
            @Override
            public void run() {
                try {
                    URL url = new URL("http://127.0.0.1:9545/api/history/update");
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("POST");
                    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    conn.setDoOutput(true);
                    conn.setConnectTimeout(3000);
                    conn.setReadTimeout(3000);

                    JSONObject payload = new JSONObject();
                    payload.put("mediaId", animeId);
                    payload.put("type", (mediaType != null && !mediaType.isEmpty()) ? mediaType : "Anime");
                    payload.put("title", animeTitle);
                    payload.put("number", episodeNumber);
                    payload.put("season", season);
                    payload.put("currentTime", currentSecs);
                    payload.put("duration", durationSecs);
                    payload.put("timeSpent", timeSpentSecs);
                    payload.put("image", imageUrl);
                    payload.put("provider", provider);
                    if (malid != null && !malid.isEmpty()) {
                        payload.put("malid", malid);
                    }

                    String jsonStr = payload.toString();
                    try (OutputStream os = conn.getOutputStream()) {
                        byte[] input = jsonStr.getBytes("utf-8");
                        os.write(input, 0, input.length);
                    }
                    conn.getResponseCode();
                    conn.disconnect();
                } catch (Exception e) {
                    Log.e("PlayerActivity", "Failed updating watch history: " + e.getMessage());
                }
            }
        });
    }

    private void saveSetting(final String key, final float value) {
        Executors.newSingleThreadExecutor().execute(new Runnable() {
            @Override
            public void run() {
                try {
                    URL url = new URL("http://127.0.0.1:9545/api/settings/update");
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("POST");
                    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    conn.setDoOutput(true);
                    conn.setConnectTimeout(3000);
                    conn.setReadTimeout(3000);

                    JSONObject payload = new JSONObject();
                    payload.put(key, value);

                    try (OutputStream os = conn.getOutputStream()) {
                        byte[] input = payload.toString().getBytes("utf-8");
                        os.write(input, 0, input.length);
                    }
                    conn.getResponseCode();
                    conn.disconnect();
                } catch (Exception e) {
                    Log.e("PlayerActivity", "Failed updating setting " + key + ": " + e.getMessage());
                }
            }
        });
    }

    private synchronized void applyResumePosition() {
        if (player == null || hasSeekedToProgress || lastProgressTimeSecs <= 0) return;
        long seekPosMs = (long) (Math.max(0.0, lastProgressTimeSecs - 5.0) * 1000);
        player.seekTo(seekPosMs);
        hasSeekedToProgress = true;
    }

    private void initCastOverlayView() {
        castOverlayLayout = new FrameLayout(this);
        FrameLayout.LayoutParams overlayParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        );
        castOverlayLayout.setLayoutParams(overlayParams);
        castOverlayLayout.setBackgroundColor(0xF00A0F1D); // Deep dark background with high opacity
        castOverlayLayout.setVisibility(View.GONE);
        castOverlayLayout.setClickable(true); // Intercept touches behind

        float density = getResources().getDisplayMetrics().density;

        LinearLayout centerLayout = new LinearLayout(this);
        centerLayout.setOrientation(LinearLayout.VERTICAL);
        centerLayout.setGravity(Gravity.CENTER);
        FrameLayout.LayoutParams centerParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT
        );
        centerParams.gravity = Gravity.CENTER;
        centerLayout.setLayoutParams(centerParams);

        // TV / Cast Icon
        ImageView castBigIcon = new ImageView(this);
        int iconPx = (int) (64 * density);
        LinearLayout.LayoutParams iconParams = new LinearLayout.LayoutParams(iconPx, iconPx);
        iconParams.gravity = Gravity.CENTER_HORIZONTAL;
        castBigIcon.setLayoutParams(iconParams);
        castBigIcon.setImageResource(R.drawable.ic_cast_connected);
        castBigIcon.setColorFilter(0xFF38BDF8); // Sky blue
        centerLayout.addView(castBigIcon);

        // Casting to <Device>
        castTitleTv = new TextView(this);
        castTitleTv.setTextSize(18);
        castTitleTv.setTypeface(Typeface.DEFAULT_BOLD);
        castTitleTv.setTextColor(0xFFFFFFFF);
        castTitleTv.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        titleParams.gravity = Gravity.CENTER_HORIZONTAL;
        titleParams.topMargin = (int) (16 * density);
        castTitleTv.setLayoutParams(titleParams);
        centerLayout.addView(castTitleTv);

        // Status (Media Title)
        castStatusTv = new TextView(this);
        castStatusTv.setTextSize(14);
        castStatusTv.setTextColor(0xFF94A3B8);
        castStatusTv.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams statusParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        statusParams.gravity = Gravity.CENTER_HORIZONTAL;
        statusParams.topMargin = (int) (8 * density);
        castStatusTv.setLayoutParams(statusParams);
        centerLayout.addView(castStatusTv);

        // Control buttons bar (Rewind 10s, Play/Pause, Forward 10s, Disconnect)
        LinearLayout controlsBar = new LinearLayout(this);
        controlsBar.setOrientation(LinearLayout.HORIZONTAL);
        controlsBar.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams controlsParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        controlsParams.gravity = Gravity.CENTER_HORIZONTAL;
        controlsParams.topMargin = (int) (28 * density);
        controlsBar.setLayoutParams(controlsParams);

        // Rewind 10s button
        TextView btnRewind = new TextView(this);
        btnRewind.setText("-10s");
        btnRewind.setTextColor(0xFFE2E8F0);
        btnRewind.setTextSize(14);
        btnRewind.setTypeface(Typeface.DEFAULT_BOLD);
        btnRewind.setGravity(Gravity.CENTER);
        int pad = (int) (12 * density);
        btnRewind.setPadding(pad, pad, pad, pad);
        GradientDrawable rwdBg = new GradientDrawable();
        rwdBg.setColor(0x33FFFFFF);
        rwdBg.setCornerRadius(10 * density);
        btnRewind.setBackground(rwdBg);
        LinearLayout.LayoutParams rwdParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        rwdParams.rightMargin = (int) (16 * density);
        btnRewind.setLayoutParams(rwdParams);
        btnRewind.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                seekCastRelative(-10000);
            }
        });
        controlsBar.addView(btnRewind);

        // Play/Pause button
        castPlayPauseBtn = new ImageView(this);
        int playBtnSize = (int) (52 * density);
        LinearLayout.LayoutParams playParams = new LinearLayout.LayoutParams(playBtnSize, playBtnSize);
        castPlayPauseBtn.setLayoutParams(playParams);
        castPlayPauseBtn.setImageResource(android.R.drawable.ic_media_pause);
        castPlayPauseBtn.setColorFilter(0xFFFFFFFF);
        GradientDrawable playBg = new GradientDrawable();
        playBg.setColor(0xFF2563EB); // Royal blue
        playBg.setCornerRadius(26 * density);
        castPlayPauseBtn.setBackground(playBg);
        int playPad = (int) (12 * density);
        castPlayPauseBtn.setPadding(playPad, playPad, playPad, playPad);
        castPlayPauseBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                toggleCastPlayPause();
            }
        });
        controlsBar.addView(castPlayPauseBtn);

        // Forward 10s button
        TextView btnForward = new TextView(this);
        btnForward.setText("+10s");
        btnForward.setTextColor(0xFFE2E8F0);
        btnForward.setTextSize(14);
        btnForward.setTypeface(Typeface.DEFAULT_BOLD);
        btnForward.setGravity(Gravity.CENTER);
        btnForward.setPadding(pad, pad, pad, pad);
        GradientDrawable fwdBg = new GradientDrawable();
        fwdBg.setColor(0x33FFFFFF);
        fwdBg.setCornerRadius(10 * density);
        btnForward.setBackground(fwdBg);
        LinearLayout.LayoutParams fwdParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        fwdParams.leftMargin = (int) (16 * density);
        fwdParams.rightMargin = (int) (20 * density);
        btnForward.setLayoutParams(fwdParams);
        btnForward.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                seekCastRelative(10000);
            }
        });
        controlsBar.addView(btnForward);

        // Disconnect button
        Button btnDisconnect = new Button(this);
        btnDisconnect.setText("Disconnect");
        btnDisconnect.setTextColor(0xFFFFFFFF);
        btnDisconnect.setTextSize(13);
        GradientDrawable discBg = new GradientDrawable();
        discBg.setColor(0xFFDC2626); // Crimson red
        discBg.setCornerRadius(10 * density);
        btnDisconnect.setBackground(discBg);
        btnDisconnect.setPadding((int) (16 * density), (int) (8 * density), (int) (16 * density), (int) (8 * density));
        btnDisconnect.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                stopCasting();
            }
        });
        controlsBar.addView(btnDisconnect);

        centerLayout.addView(controlsBar);
        castOverlayLayout.addView(centerLayout);

        rootLayout.addView(castOverlayLayout);
    }

    private void showCastDialog() {
        if (isActivityDead()) return;

        AlertDialog.Builder builder = new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert);
        builder.setTitle("Cast to TV / Device");

        float density = getResources().getDisplayMetrics().density;
        LinearLayout contentLayout = new LinearLayout(this);
        contentLayout.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (20 * density);
        contentLayout.setPadding(pad, pad, pad, pad);

        final TextView statusTv = new TextView(this);
        statusTv.setText("Searching for TV devices on local Wi-Fi...\n(Samsung, LG, Sony, Roku, Chromecast)");
        statusTv.setTextColor(0xFFCCCCCC);
        statusTv.setTextSize(14);
        contentLayout.addView(statusTv);

        final ProgressBar spinner = new ProgressBar(this);
        spinner.setIndeterminate(true);
        LinearLayout.LayoutParams spinParams = new LinearLayout.LayoutParams(
                (int) (36 * density), (int) (36 * density));
        spinParams.gravity = Gravity.CENTER_HORIZONTAL;
        spinParams.topMargin = (int) (16 * density);
        spinner.setLayoutParams(spinParams);
        contentLayout.addView(spinner);

        final LinearLayout listLayout = new LinearLayout(this);
        listLayout.setOrientation(LinearLayout.VERTICAL);
        listLayout.setVisibility(View.GONE);
        contentLayout.addView(listLayout);

        builder.setView(contentLayout);
        builder.setNegativeButton("Cancel", null);
        final AlertDialog dialog = builder.create();
        dialog.show();

        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    URL url = new URL("http://127.0.0.1:9545/api/cast/devices");
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(8000);
                    conn.setReadTimeout(8000);

                    int code = conn.getResponseCode();
                    if (code == 200) {
                        BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "utf-8"));
                        StringBuilder sb = new StringBuilder();
                        String line;
                        while ((line = br.readLine()) != null) sb.append(line);
                        br.close();

                        JSONObject res = new JSONObject(sb.toString());
                        final JSONArray devices = res.optJSONArray("devices");

                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                if (isActivityDead() || !dialog.isShowing()) return;
                                spinner.setVisibility(View.GONE);

                                if (devices == null || devices.length() == 0) {
                                    statusTv.setText("No TV devices found on this Wi-Fi network.\n\nMake sure your TV is on and connected to the same Wi-Fi as this phone.");
                                    return;
                                }

                                statusTv.setText("Select a TV device to begin casting:");
                                listLayout.setVisibility(View.VISIBLE);
                                listLayout.removeAllViews();

                                for (int i = 0; i < devices.length(); i++) {
                                    final JSONObject dev = devices.optJSONObject(i);
                                    if (dev == null) continue;

                                    String name = dev.optString("friendlyName", "Unknown TV");
                                    String type = dev.optString("type", "DLNA / UPnP");
                                    String ip = dev.optString("ip", "");

                                    LinearLayout item = new LinearLayout(PlayerActivity.this);
                                    item.setOrientation(LinearLayout.VERTICAL);
                                    item.setPadding((int) (12 * density), (int) (12 * density), (int) (12 * density), (int) (12 * density));
                                    GradientDrawable itemBg = new GradientDrawable();
                                    itemBg.setColor(0x22FFFFFF);
                                    itemBg.setCornerRadius(8 * density);
                                    item.setBackground(itemBg);
                                    LinearLayout.LayoutParams itemParams = new LinearLayout.LayoutParams(
                                            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
                                    itemParams.topMargin = (int) (10 * density);
                                    item.setLayoutParams(itemParams);

                                    TextView titleTv = new TextView(PlayerActivity.this);
                                    titleTv.setText(name);
                                    titleTv.setTextColor(0xFFFFFFFF);
                                    titleTv.setTextSize(16);
                                    titleTv.setTypeface(Typeface.DEFAULT_BOLD);
                                    item.addView(titleTv);

                                    TextView subTv = new TextView(PlayerActivity.this);
                                    subTv.setText(type + (!ip.isEmpty() ? " • " + ip : ""));
                                    subTv.setTextColor(0xFF94A3B8);
                                    subTv.setTextSize(12);
                                    subTv.setPadding(0, (int) (4 * density), 0, 0);
                                    item.addView(subTv);

                                    item.setOnClickListener(new View.OnClickListener() {
                                        @Override
                                        public void onClick(View v) {
                                            dialog.dismiss();
                                            startCastingToTv(dev);
                                        }
                                    });

                                    listLayout.addView(item);
                                }
                            }
                        });
                    } else {
                        throw new Exception("HTTP " + code);
                    }
                } catch (final Exception e) {
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            if (isActivityDead() || !dialog.isShowing()) return;
                            spinner.setVisibility(View.GONE);
                            statusTv.setText("Scan failed: " + e.getMessage() + "\nEnsure local server is running.");
                        }
                    });
                }
            }
        }).start();
    }

    private void showCastActiveDialog() {
        if (isActivityDead()) return;

        AlertDialog.Builder builder = new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert);
        builder.setTitle("Casting to " + (castingDeviceName != null ? castingDeviceName : "TV"));
        builder.setMessage("Media is currently streaming to your TV screen.");
        builder.setPositiveButton("Disconnect", new DialogInterface.OnClickListener() {
            @Override
            public void onClick(DialogInterface d, int w) {
                stopCasting();
            }
        });
        builder.setNeutralButton(isCastPlaying ? "Pause" : "Play", new DialogInterface.OnClickListener() {
            @Override
            public void onClick(DialogInterface d, int w) {
                toggleCastPlayPause();
            }
        });
        builder.setNegativeButton("Close", null);
        builder.show();
    }

    private void startCastingToTv(final JSONObject dev) {
        if (isActivityDead()) return;

        // Pause local player
        if (player != null && player.isPlaying()) {
            player.pause();
        }

        final long currentPosMs = player != null ? Math.max(0, player.getCurrentPosition()) : 0;
        isCastingToTv = true;
        castingDeviceName = dev.optString("friendlyName", "TV");
        isCastPlaying = true;

        if (btnCastIcon != null) {
            btnCastIcon.setImageResource(R.drawable.ic_cast_connected);
        }
        if (castOverlayLayout != null) {
            castOverlayLayout.setVisibility(View.VISIBLE);
        }
        if (castTitleTv != null) {
            castTitleTv.setText("Casting to " + castingDeviceName);
        }
        if (castStatusTv != null) {
            castStatusTv.setText(animeTitle);
        }
        if (castPlayPauseBtn != null) {
            castPlayPauseBtn.setImageResource(android.R.drawable.ic_media_pause);
        }

        Toast.makeText(this, "Connecting to " + castingDeviceName + "...", Toast.LENGTH_SHORT).show();

        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    URL url = new URL("http://127.0.0.1:9545/api/cast/start");
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("POST");
                    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    conn.setDoOutput(true);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(15000);

                    JSONObject payload = new JSONObject();
                    payload.put("device", dev);
                    payload.put("deviceId", dev.optString("id", dev.optString("location", "")));
                    payload.put("videoUrl", currentVideoUrl != null ? currentVideoUrl : "");
                    payload.put("url", currentVideoUrl != null ? currentVideoUrl : "");
                    payload.put("title", animeTitle != null ? animeTitle : "StrawVerse Stream");
                    payload.put("positionMs", currentPosMs);
                    payload.put("position", currentPosMs / 1000.0);

                    JSONObject headersObj = new JSONObject();
                    if (currentHeaders != null) {
                        for (Map.Entry<String, String> entry : currentHeaders.entrySet()) {
                            headersObj.put(entry.getKey(), entry.getValue());
                        }
                    }
                    payload.put("headers", headersObj);

                    try (OutputStream os = conn.getOutputStream()) {
                        byte[] bytes = payload.toString().getBytes("utf-8");
                        os.write(bytes, 0, bytes.length);
                    }

                    int code = conn.getResponseCode();
                    if (code == 200) {
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                if (isActivityDead()) return;
                                Toast.makeText(PlayerActivity.this, "Casting to " + castingDeviceName, Toast.LENGTH_SHORT).show();
                                startCastPolling();
                            }
                        });
                    } else {
                        BufferedReader br = new BufferedReader(new InputStreamReader(
                                conn.getErrorStream() != null ? conn.getErrorStream() : conn.getInputStream(), "utf-8"));
                        StringBuilder sb = new StringBuilder();
                        String line;
                        while ((line = br.readLine()) != null) sb.append(line);
                        br.close();
                        throw new Exception("HTTP " + code + ": " + sb.toString());
                    }
                } catch (final Exception e) {
                    Log.e("PlayerActivity", "startCastingToTv failed: " + e.getMessage());
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            if (isActivityDead()) return;
                            Toast.makeText(PlayerActivity.this, "Failed to cast: " + e.getMessage(), Toast.LENGTH_LONG).show();
                            stopCasting();
                        }
                    });
                }
            }
        }).start();
    }

    private void toggleCastPlayPause() {
        final boolean nextState = !isCastPlaying;
        isCastPlaying = nextState;
        if (castPlayPauseBtn != null) {
            castPlayPauseBtn.setImageResource(nextState ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play);
        }

        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    String endpoint = nextState ? "http://127.0.0.1:9545/api/cast/play" : "http://127.0.0.1:9545/api/cast/pause";
                    URL url = new URL(endpoint);
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("POST");
                    conn.setConnectTimeout(5000);
                    conn.setReadTimeout(5000);
                    conn.getResponseCode();
                } catch (Exception e) {
                    Log.w("PlayerActivity", "toggleCastPlayPause error: " + e.getMessage());
                }
            }
        }).start();
    }

    private void seekCastRelative(final long deltaMs) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    URL statusUrl = new URL("http://127.0.0.1:9545/api/cast/status");
                    HttpURLConnection sConn = (HttpURLConnection) statusUrl.openConnection();
                    sConn.setRequestMethod("GET");
                    sConn.setConnectTimeout(5000);
                    sConn.setReadTimeout(5000);
                    if (sConn.getResponseCode() == 200) {
                        BufferedReader br = new BufferedReader(new InputStreamReader(sConn.getInputStream(), "utf-8"));
                        StringBuilder sb = new StringBuilder();
                        String l;
                        while ((l = br.readLine()) != null) sb.append(l);
                        br.close();
                        JSONObject sObj = new JSONObject(sb.toString());
                        long curPos = sObj.optLong("positionMs", 0);
                        long targetPos = Math.max(0, curPos + deltaMs);

                        URL seekUrl = new URL("http://127.0.0.1:9545/api/cast/seek");
                        HttpURLConnection conn = (HttpURLConnection) seekUrl.openConnection();
                        conn.setRequestMethod("POST");
                        conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                        conn.setDoOutput(true);
                        JSONObject payload = new JSONObject();
                        payload.put("positionMs", targetPos);
                        try (OutputStream os = conn.getOutputStream()) {
                            byte[] b = payload.toString().getBytes("utf-8");
                            os.write(b, 0, b.length);
                        }
                        conn.getResponseCode();
                    }
                } catch (Exception e) {
                    Log.w("PlayerActivity", "seekCastRelative error: " + e.getMessage());
                }
            }
        }).start();
    }

    private void stopCasting() {
        stopCastPolling();
        isCastingToTv = false;
        castingDeviceName = null;
        isCastPlaying = false;

        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (btnCastIcon != null) {
                    btnCastIcon.setImageResource(R.drawable.ic_cast);
                }
                if (castOverlayLayout != null) {
                    castOverlayLayout.setVisibility(View.GONE);
                }
            }
        });

        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    URL url = new URL("http://127.0.0.1:9545/api/cast/stop");
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("POST");
                    conn.setConnectTimeout(5000);
                    conn.setReadTimeout(5000);
                    conn.getResponseCode();
                } catch (Exception e) {
                    Log.w("PlayerActivity", "stopCasting error: " + e.getMessage());
                }
            }
        }).start();
    }

    private void startCastPolling() {
        stopCastPolling();
        castPollRunnable = new Runnable() {
            @Override
            public void run() {
                if (isActivityDead() || !isCastingToTv) return;

                new Thread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            URL url = new URL("http://127.0.0.1:9545/api/cast/status");
                            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                            conn.setRequestMethod("GET");
                            conn.setConnectTimeout(4000);
                            conn.setReadTimeout(4000);
                            if (conn.getResponseCode() == 200) {
                                BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "utf-8"));
                                StringBuilder sb = new StringBuilder();
                                String line;
                                while ((line = br.readLine()) != null) sb.append(line);
                                br.close();

                                JSONObject st = new JSONObject(sb.toString());
                                final String state = st.optString("state", "");
                                final boolean active = st.optBoolean("isCasting", true);

                                runOnUiThread(new Runnable() {
                                    @Override
                                    public void run() {
                                        if (isActivityDead() || !isCastingToTv) return;
                                        if (!active) {
                                            stopCasting();
                                            return;
                                        }
                                        if ("PLAYING".equalsIgnoreCase(state)) {
                                            isCastPlaying = true;
                                            if (castPlayPauseBtn != null) {
                                                castPlayPauseBtn.setImageResource(android.R.drawable.ic_media_pause);
                                            }
                                        } else if ("PAUSED_PLAYBACK".equalsIgnoreCase(state) || "PAUSED".equalsIgnoreCase(state)) {
                                            isCastPlaying = false;
                                            if (castPlayPauseBtn != null) {
                                                castPlayPauseBtn.setImageResource(android.R.drawable.ic_media_play);
                                            }
                                        }
                                    }
                                });
                            }
                        } catch (Exception ignored) {}

                        if (!isActivityDead() && isCastingToTv) {
                            castPollHandler.postDelayed(castPollRunnable, 3000);
                        }
                    }
                }).start();
            }
        };
        castPollHandler.postDelayed(castPollRunnable, 3000);
    }

    private void stopCastPolling() {
        if (castPollRunnable != null) {
            castPollHandler.removeCallbacks(castPollRunnable);
            castPollRunnable = null;
        }
    }

    private void fetchHistoryAndSettings() {
        new Thread(new Runnable() {
            @Override
            public void run() {
                // 1. Fetch settings
                try {
                    URL url = new URL("http://127.0.0.1:9545/api/settings/get");
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("POST");
                    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    conn.setDoOutput(true);
                    conn.setConnectTimeout(10000);
                    conn.setReadTimeout(10000);
                    
                    JSONObject payload = new JSONObject();
                    JSONArray argsArr = new JSONArray();
                    JSONArray keysArr = new JSONArray();
                    keysArr.put("playerSpeed");
                    keysArr.put("preferredSubtitleLanguages");
                    keysArr.put("subtitleLang");
                    keysArr.put("autoSkipIntro");
                    keysArr.put("autoPlayNextEpisode");
                    keysArr.put("quality");
                    keysArr.put("subColor");
                    keysArr.put("subBorderColor");
                    keysArr.put("subBgColor");
                    keysArr.put("subFontSize");
                    argsArr.put(keysArr);
                    payload.put("args", argsArr);
                    try (OutputStream os = conn.getOutputStream()) {
                        byte[] input = payload.toString().getBytes("utf-8");
                        os.write(input, 0, input.length);
                    }
                    
                    int code = conn.getResponseCode();
                    if (code == 200) {
                        BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "utf-8"));
                        StringBuilder sb = new StringBuilder();
                        String line;
                        while ((line = br.readLine()) != null) {
                            sb.append(line);
                        }
                        JSONObject response = new JSONObject(sb.toString());
                        JSONObject result = response.optJSONObject("result");
                        if (result != null) {
                            JSONObject settings = result.optJSONObject("settings");
                            if (settings != null) {
                                autoSkipIntro = settings.optBoolean("autoSkipIntro", false);
                                autoPlayNextEpisode = settings.optBoolean("autoPlayNextEpisode", true);
                                if (settings.has("preferredSubtitleLanguages")) {
                                    preferredSubtitleLanguagesList.clear();
                                    JSONArray arr = settings.optJSONArray("preferredSubtitleLanguages");
                                    if (arr != null) {
                                        for (int i = 0; i < arr.length(); i++) {
                                            String l = arr.optString(i, "").trim();
                                            if (!l.isEmpty()) preferredSubtitleLanguagesList.add(l);
                                        }
                                    }
                                    preferredSubtitleLanguagesExplicitlyLoaded = true;
                                    if (!preferredSubtitleLanguagesList.isEmpty()) {
                                        preferredSubtitleLang = preferredSubtitleLanguagesList.get(0);
                                    } else {
                                        preferredSubtitleLang = "off";
                                    }
                                } else if (settings.has("subtitleLang")) {
                                    String l = settings.optString("subtitleLang", "english").trim();
                                    preferredSubtitleLanguagesList.clear();
                                    if (!l.isEmpty() && !l.equalsIgnoreCase("off") && !l.equalsIgnoreCase("none")) {
                                        preferredSubtitleLanguagesList.add(l);
                                    }
                                    preferredSubtitleLang = l;
                                    preferredSubtitleLanguagesExplicitlyLoaded = true;
                                }

                                runOnUiThread(new Runnable() {
                                    @Override
                                    public void run() {
                                        if (isActivityDead()) return;
                                        if (rawSubtitlesArray != null && rawSubtitlesArray.length() > 0) {
                                            JSONArray filtered = filterSubtitlesByPreference(rawSubtitlesArray);
                                            if (filtered.length() > 0 || (preferredSubtitleLanguagesExplicitlyLoaded && preferredSubtitleLanguagesList.isEmpty())) {
                                                subtitlesArray = filtered;
                                            }
                                            applyPreferredSubtitleLanguage();
                                            if (player != null) {
                                                if (selectedSubtitleIndex >= 0) {
                                                    selectSubtitle(selectedSubtitleIndex, false);
                                                } else {
                                                    selectSubtitle(-1, false);
                                                }
                                            }
                                        }
                                    }
                                });
                                if (settings.has("quality")) {
                                    preferredQuality = settings.optString("quality", "highest");
                                }
                                if (settings.has("playerSpeed")) {
                                    try {
                                        float spd = (float) settings.getDouble("playerSpeed");
                                        if (spd > 0) {
                                            savedSpeed = spd;
                                            runOnUiThread(new Runnable() {
                                                @Override
                                                public void run() {
                                                    if (isActivityDead()) return;
                                                    if (player != null) {
                                                        player.setPlaybackSpeed(savedSpeed);
                                                    }
                                                }
                                            });
                                        }
                                    } catch (Exception e) {}
                                }
                                if (settings.has("subColor")) {
                                    subTextColor = parseColorHex(settings.optString("subColor"), Color.WHITE);
                                }
                                if (settings.has("subBorderColor")) {
                                    subBorderColor = parseColorHex(settings.optString("subBorderColor"), Color.BLACK);
                                }
                                if (settings.has("subBgColor")) {
                                    subBgColor = parseColorHex(settings.optString("subBgColor"), Color.TRANSPARENT);
                                }
                                if (settings.has("subFontSize")) {
                                    float sz = (float) settings.optDouble("subFontSize", 46.0);
                                    if (sz > 0) subFontSizeSp = Math.max(12f, Math.min(48f, sz / 2.2f));
                                }
                                runOnUiThread(new Runnable() {
                                    @Override
                                    public void run() {
                                        if (isActivityDead()) return;
                                        applySubtitleStyle();
                                    }
                                });
                            }
                        }
                    }
                    conn.disconnect();
                } catch (Exception e) {
                    Log.e("PlayerActivity", "Error fetching settings: " + e.getMessage());
                }

                // 2. Fetch watch history progress
                if (animeId != null && !animeId.isEmpty()) {
                    try {
                        String progressType = (mediaType != null && !mediaType.isEmpty()) ? mediaType : "Anime";
                        String urlStr = "http://127.0.0.1:9545/api/history/progress?mediaId=" 
                            + Uri.encode(animeId) + "&type=" + Uri.encode(progressType);
                        URL url = new URL(urlStr);
                        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                        conn.setRequestMethod("GET");
                        conn.setConnectTimeout(3000);
                        conn.setReadTimeout(3000);
                        
                        int code = conn.getResponseCode();
                        if (code == 200) {
                            BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "utf-8"));
                            StringBuilder sb = new StringBuilder();
                            String line;
                            while ((line = br.readLine()) != null) {
                                sb.append(line);
                            }
                            JSONObject response = new JSONObject(sb.toString());
                            JSONObject matchedProgress = null;
                            JSONArray episodesStatus = response.optJSONArray("episodesStatus");
                            if (episodesStatus != null) {
                                for (int i = 0; i < episodesStatus.length(); i++) {
                                    JSONObject epItem = episodesStatus.optJSONObject(i);
                                    if (epItem == null) continue;
                                    double itemNum = epItem.optDouble("number", -1.0);
                                    if (Math.abs(itemNum - episodeNumber) < 0.01) {
                                        if (!"Movies".equalsIgnoreCase(progressType) || epItem.optInt("season", 1) == season) {
                                            matchedProgress = epItem;
                                            break;
                                        }
                                    }
                                }
                            }
                            JSONObject lastProgress = response.optJSONObject("lastProgress");
                            if (matchedProgress == null && lastProgress != null) {
                                double savedEpNum = lastProgress.optDouble("number", -1.0);
                                boolean seasonOk = !"Movies".equalsIgnoreCase(progressType) || lastProgress.optInt("season", 1) == season;
                                if (Math.abs(savedEpNum - episodeNumber) < 0.01 && seasonOk) {
                                    matchedProgress = lastProgress;
                                }
                            }
                            if (matchedProgress != null) {
                                double savedTime = matchedProgress.optDouble("currentTime", 0.0);
                                double recDur = matchedProgress.optDouble("duration", 0.0);
                                boolean isCompleted = matchedProgress.optBoolean("isCompleted", false) || matchedProgress.optInt("is_completed", 0) == 1;
                                boolean nearEnd = (recDur > 0) ? (savedTime >= recDur - 15) : isCompleted;

                                if (nearEnd || savedTime >= 86400 || savedTime <= 0) {
                                    lastProgressTimeSecs = 0;
                                } else {
                                    lastProgressTimeSecs = savedTime;
                                }
                                runOnUiThread(new Runnable() {
                                    @Override
                                    public void run() {
                                        if (isActivityDead()) return;
                                        applyResumePosition();
                                    }
                                });
                            }
                        }
                        conn.disconnect();
                    } catch (Exception e) {
                        Log.e("PlayerActivity", "Error fetching watch progress: " + e.getMessage());
                    }
                }
            }
        }).start();
    }

    private boolean isFetchingSkipTimes = false;
    private boolean hasFetchedSkipTimes = false;

    private void fetchSkipTimesFromAniSkip(final String malId, final double epNum, final long durationMs) {
        if (isFetchingSkipTimes || hasFetchedSkipTimes) return;
        hasFetchedSkipTimes = true;
        isFetchingSkipTimes = true;
        
        final long durationSecs = (durationMs > 0) ? (durationMs / 1000) : 1440;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    int epInt = (int) epNum;
                    String urlStr = "https://api.aniskip.com/v2/skip-times/" + malId + "/" + epInt 
                        + "?types[]=op&types[]=ed&types[]=mixed-op&types[]=mixed-ed&episodeLength=" + durationSecs;
                    
                    URL url = new URL(urlStr);
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(5000);
                    conn.setReadTimeout(5000);
                    
                    int code = conn.getResponseCode();
                    if (code == 200) {
                        BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "utf-8"));
                        StringBuilder sb = new StringBuilder();
                        String line;
                        while ((line = br.readLine()) != null) {
                            sb.append(line);
                        }
                        JSONObject response = new JSONObject(sb.toString());
                        if (response.optBoolean("found", false)) {
                            JSONArray results = response.optJSONArray("results");
                            if (results != null) {
                                final JSONArray normalizedList = new JSONArray();
                                for (int i = 0; i < results.length(); i++) {
                                    JSONObject st = results.getJSONObject(i);
                                    JSONObject normalizedSt = new JSONObject();
                                    
                                    String skipType = st.optString("skipType", st.optString("skip_type", ""));
                                    normalizedSt.put("skip_type", skipType);
                                    
                                    JSONObject interval = st.optJSONObject("interval");
                                    if (interval != null) {
                                        JSONObject normalizedInterval = new JSONObject();
                                        double start = interval.optDouble("startTime", interval.optDouble("start_time", 0.0));
                                        double end = interval.optDouble("endTime", interval.optDouble("end_time", 0.0));
                                        normalizedInterval.put("start_time", start);
                                        normalizedInterval.put("end_time", end);
                                        normalizedSt.put("interval", normalizedInterval);
                                    }
                                    normalizedList.put(normalizedSt);
                                }
                                
                                runOnUiThread(new Runnable() {
                                    @Override
                                    public void run() {
                                        if (isActivityDead()) return;
                                        skipTimesArray = normalizedList;
                                        setupSeekbarHighlights();
                                    }
                                });
                            }
                        }
                    }
                    conn.disconnect();
                } catch (Exception e) {
                    Log.e("PlayerActivity", "Failed to fetch skip times from AniSkip: " + e.getMessage());
                } finally {
                    isFetchingSkipTimes = false;
                }
            }
        }).start();
    }

    private synchronized void releasePlayer() {
        if (isTerminated && player == null && rawPlayer == null) return;
        isTerminated = true;

        stopCustomCueSync();

        try {
            stopCastPolling();
        } catch (Exception ignored) {}
        try {
            skipCheckHandler.removeCallbacks(skipCheckRunnable);
        } catch (Exception ignored) {}
        try {
            hudHandler.removeCallbacks(hudRunnable);
        } catch (Exception ignored) {}

        if (playerView != null) {
            try {
                playerView.setPlayer(null);
            } catch (Exception ignored) {}
        }

        if (mediaSession != null) {
            try {
                mediaSession.release();
            } catch (Exception ignored) {}
            mediaSession = null;
        }

        if (player != null) {
            try {
                reportProgress();
            } catch (Exception ignored) {}
            try {
                player.pause();
            } catch (Exception ignored) {}
            try {
                player.stop();
            } catch (Exception ignored) {}
            try {
                player.clearMediaItems();
            } catch (Exception ignored) {}
            try {
                player.release();
            } catch (Exception ignored) {}
            player = null;
        }

        if (rawPlayer != null) {
            try {
                rawPlayer.pause();
            } catch (Exception ignored) {}
            try {
                rawPlayer.stop();
            } catch (Exception ignored) {}
            try {
                rawPlayer.clearMediaItems();
            } catch (Exception ignored) {}
            try {
                rawPlayer.release();
            } catch (Exception ignored) {}
            rawPlayer = null;
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // Watch Together's "Show player": just come back to the front.
        if (intent.getBooleanExtra(WatchTogetherPlayer.EXTRA_RAISE, false)) return;
        if (wt != null) wt.closed(true); // another episode, not a stop for the room
        setIntent(intent);
        releasePlayer();
        isTerminated = false;
        recreate();
    }

    @Override
    public void finish() {
        releasePlayer();
        super.finish();
    }

    @Override
    public void onBackPressed() {
        if (wt != null && wt.onBack()) return;
        releasePlayer();
        super.onBackPressed();
        finish();
    }

    private void enterPipMode() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) return;
        try {
            Rational aspectRatio = new Rational(16, 9);
            if (player != null) {
                VideoSize vs = player.getVideoSize();
                if (vs != null && vs.width > 0 && vs.height > 0) {
                    double ratio = (double) vs.width / (double) vs.height;
                    if (ratio >= 0.42 && ratio <= 2.39) {
                        aspectRatio = new Rational(vs.width, vs.height);
                    }
                }
            }
            PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder()
                    .setAspectRatio(aspectRatio);
            enterPictureInPictureMode(builder.build());
        } catch (Exception e) {
            Log.w("PlayerActivity", "Failed to enter PiP mode: " + e.getMessage());
        }
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                player != null &&
                player.isPlaying() &&
                !isFinishing() &&
                !isTerminated &&
                !isCastingToTv) {
            enterPipMode();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        if (wt != null) wt.setPip(isInPictureInPictureMode);
        if (isInPictureInPictureMode) {
            if (playerView != null) {
                playerView.hideController();
                playerView.setUseController(false);
            }
            if (topBar != null) topBar.setVisibility(View.GONE);
            if (skipButton != null) skipButton.setVisibility(View.GONE);
            if (hudTextView != null) hudTextView.setVisibility(View.GONE);
        } else {
            if (playerView != null) {
                playerView.setUseController(true);
            }
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            );
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isInPictureInPictureMode()) {
            return;
        }
        skipCheckHandler.removeCallbacks(skipCheckRunnable);
        if (isFinishing() || isDestroyed() || isTerminated) {
            releasePlayer();
        } else if (player != null) {
            try {
                reportProgress();
                player.pause();
            } catch (Exception ignored) {}
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        skipCheckHandler.removeCallbacks(skipCheckRunnable);
        if (isFinishing() || isDestroyed() || isTerminated) {
            releasePlayer();
        } else if (player != null) {
            try {
                reportProgress();
                player.pause();
            } catch (Exception e) {
                Log.e("PlayerActivity", "Error pausing player onStop: " + e.getMessage());
            }
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (player != null) {
            switch (keyCode) {
                case KeyEvent.KEYCODE_HEADSETHOOK:
                case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
                    if (player.isPlaying()) {
                        player.pause();
                    } else {
                        player.play();
                    }
                    return true;
                case KeyEvent.KEYCODE_MEDIA_PLAY:
                    player.play();
                    return true;
                case KeyEvent.KEYCODE_MEDIA_PAUSE:
                case KeyEvent.KEYCODE_MEDIA_STOP:
                    player.pause();
                    return true;
                case KeyEvent.KEYCODE_MEDIA_NEXT:
                    if (nextEpisode != null) {
                        loadNewEpisode(nextEpisode);
                    }
                    return true;
                case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
                    if (prevEpisode != null) {
                        loadNewEpisode(prevEpisode);
                    }
                    return true;
                case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
                    player.seekTo(player.getCurrentPosition() + 10000L);
                    return true;
                case KeyEvent.KEYCODE_MEDIA_REWIND:
                    player.seekTo(Math.max(0L, player.getCurrentPosition() - 10000L));
                    return true;
                default:
                    break;
            }
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onDestroy() {
        if (wt != null) wt.destroy();
        releasePlayer();
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (wt != null) wt.onPermissionResult(requestCode, grantResults);
    }

    // This episode, in the shape the app's Watch Together panel shares (as for the desktop player).
    private JSObject watchTogetherMedia() {
        JSObject o = new JSObject();
        o.put("mediaId", animeId);
        o.put("episodeId", currentEpisodeId);
        o.put("episode", episodeNumber);
        o.put("type", mediaType);
        o.put("provider", provider);
        o.put("subdub", subdub);
        o.put("title", animeTitle);
        o.put("image", imageUrl);
        o.put("malid", malid);
        o.put("isDownloaded", downloaded);
        return o;
    }
}
