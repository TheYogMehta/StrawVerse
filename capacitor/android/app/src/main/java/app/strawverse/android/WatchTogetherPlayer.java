package app.strawverse.android;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.text.InputFilter;
import android.text.InputType;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.TextUtils;
import android.text.style.ForegroundColorSpan;
import android.text.style.StyleSpan;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.media3.common.Player;
import com.getcapacitor.JSObject;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;

// Watch Together inside PlayerActivity: follows the room (actions from WatchTogetherPlugin),
// reports the player (loads, progress, speed, close) and draws the room's chat and mic,
// in the app's theme colors, like the desktop player's watchtogether.lua.
final class WatchTogetherPlayer {
    interface Host {
        Player player(); // null between episodes
        void showOsd(String text);
        void hideControls();
    }

    static final int MIC_PERMISSION_REQUEST = 4711;
    static final String EXTRA_RAISE = "watchTogetherRaise";
    private static final long VISIBLE_MS = 10_000;
    private static final long MIC_NOTE_MS = 2_500;
    private static final int MAX_ON_SCREEN = 5;
    // While typing the keyboard covers most of a phone in landscape: the box goes to the top with the last few lines.
    private static final int TYPING_HISTORY = 2;
    private static final int MAX_KEPT = 50;

    private static WeakReference<WatchTogetherPlayer> current = new WeakReference<>(null);

    private static final class Message {
        final String kind, name, text;
        final boolean history;
        final long at;

        Message(WatchTogetherAction a) {
            kind = a.kind;
            name = a.name.isEmpty() ? "Guest" : a.name;
            text = a.text;
            history = a.history;
            at = System.currentTimeMillis();
        }
    }

    private final Activity activity;
    private final Host host;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final List<Message> messages = new ArrayList<>();
    private final float density;

    private int accent = 0xFF7C3AED, text = 0xFFF3F4F6, muted = 0xFF9CA3AF, bg = 0xFF16181F, live = 0xFFEF4444;
    private boolean room, typing, pip;
    private boolean micOn, micPtt, micHeld;
    private long micChangedAt;
    private boolean fileReady, closed = true;
    private Float hostSpeed; // set by the room: kept over the user's own default speed

    private FrameLayout overlay;
    private LinearLayout stack, inputRow;
    private EditText input;
    private TextView micBadge;
    private ImageView chatButton, micButton;

    private final Runnable progressTick = new Runnable() {
        @Override
        public void run() {
            reportProgress();
            ui.postDelayed(this, 1000);
        }
    };
    private final Runnable rerender = this::render;

    WatchTogetherPlayer(Activity activity, Host host) {
        this.activity = activity;
        this.host = host;
        this.density = activity.getResources().getDisplayMetrics().density;
        current = new WeakReference<>(this);
    }

    // ---- from the room (WatchTogetherPlugin, any thread) ----

    static boolean apply(WatchTogetherAction a, Activity from) {
        WatchTogetherPlayer p = current.get();
        if (p == null || p.activity.isFinishing() || p.activity.isDestroyed()) return false;
        if ("raise".equals(a.op)) {
            // Brings the player back (also out of picture-in-picture) without restarting it.
            Context c = from != null ? from : p.activity;
            Intent i = new Intent(c, PlayerActivity.class).putExtra(EXTRA_RAISE, true);
            if (from == null) i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(i);
            return true;
        }
        p.ui.post(() -> p.applyNow(a));
        return true;
    }

    private void applyNow(WatchTogetherAction a) {
        if (activity.isFinishing() || activity.isDestroyed()) return;
        Player player = host.player();
        switch (a.op) {
            case "pause":
                if (player != null) player.pause();
                break;
            case "play":
                if (player != null) player.play();
                break;
            case "seek":
                if (player != null) player.seekTo((long) (a.number * 1000));
                break;
            case "speed":
                hostSpeed = (float) a.number;
                if (player != null) player.setPlaybackSpeed(hostSpeed);
                break;
            case "quit":
                activity.finish();
                break;
            case "osd":
                host.showOsd(a.text);
                break;
            case "chat":
                messages.add(new Message(a));
                while (messages.size() > MAX_KEPT) messages.remove(0);
                render();
                if (!a.history) ui.postDelayed(rerender, VISIBLE_MS + 50);
                break;
            case "mic":
                micOn = a.on;
                micPtt = a.ptt;
                if (!a.quiet) {
                    micChangedAt = System.currentTimeMillis();
                    ui.postDelayed(rerender, MIC_NOTE_MS + 50);
                }
                render();
                break;
            case "room":
                setRoom(a);
                break;
            default:
                break;
        }
    }

    private void setRoom(WatchTogetherAction a) {
        room = a.on;
        messages.clear(); // the app sends the recent chat again with every "on"
        if (room) {
            accent = color(a.theme[0], accent);
            text = color(a.theme[1], text);
            muted = color(a.theme[2], muted);
            bg = color(a.theme[3], bg);
            live = color(a.theme[4], live);
        } else {
            closeTyping();
            hostSpeed = null;
        }
        if (chatButton != null) chatButton.setVisibility(room ? View.VISIBLE : View.GONE);
        if (micButton != null) micButton.setVisibility(room ? View.VISIBLE : View.GONE);
        render();
    }

    private static int color(String hex, int fallback) {
        if (hex == null) return fallback;
        try {
            return Color.parseColor(hex);
        } catch (IllegalArgumentException e) {
            return fallback;
        }
    }

    // ---- from PlayerActivity ----

    // The player started on an episode (its first one, or its own next/previous).
    void localLoad(JSObject options) {
        if (!closed) closed(true);
        closed = false;
        fileReady = false;
        WatchTogetherPlugin.emit("native-local-load", options);
    }

    // STATE_READY: the first one after a load is "the file is open".
    void ready() {
        if (fileReady || closed) return;
        fileReady = true;
        WatchTogetherPlugin.emit("mpv-file-loaded", null);
        ui.removeCallbacks(progressTick);
        ui.post(progressTick);
    }

    void reportProgress() {
        Player player = host.player();
        if (!fileReady || closed || player == null) return;
        JSObject p = new JSObject();
        p.put("currentTime", player.getCurrentPosition() / 1000.0);
        long d = player.getDuration();
        p.put("duration", d > 0 ? d / 1000.0 : 0);
        p.put("paused", !player.getPlayWhenReady());
        WatchTogetherPlugin.emit("mpv-progress", p);
    }

    void speedChanged(float speed) {
        JSObject s = new JSObject();
        s.put("name", "speed");
        s.put("value", (double) speed);
        WatchTogetherPlugin.emit("mpv-setting-changed", s);
    }

    float speedFor(float ownDefault) {
        return hostSpeed != null ? hostSpeed : ownDefault;
    }

    // switching: the player moves on to another episode (no "stop" for the room).
    void closed(boolean switching) {
        if (closed) return;
        closed = true;
        fileReady = false;
        ui.removeCallbacks(progressTick);
        JSObject d = new JSObject();
        if (switching) d.put("action", "next");
        WatchTogetherPlugin.emit("mpv-closed", d);
        if (micHeld) talk("up");
    }

    void destroy() {
        closed(false);
        ui.removeCallbacksAndMessages(null);
        if (current.get() == this) current = new WeakReference<>(null);
    }

    void setPip(boolean inPip) {
        pip = inPip;
        if (inPip) closeTyping();
        // The finger holding the mic can't lift off a button that's gone; the mic itself stays as set.
        if (inPip && micHeld) talk("up");
        if (overlay != null) overlay.setVisibility(inPip ? View.GONE : View.VISIBLE);
    }

    boolean isTyping() {
        return typing;
    }

    // Back while typing closes the chat box instead of the player.
    boolean onBack() {
        if (!typing) return false;
        closeTyping();
        return true;
    }

    // Touches on the chat box go to it, not to the player's swipe gestures.
    boolean ownsTouch(MotionEvent e) {
        return typing && inputRow != null && hit(inputRow, e);
    }

    void onPermissionResult(int requestCode, int[] results) {
        if (requestCode != MIC_PERMISSION_REQUEST) return;
        boolean granted = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
        if (granted && WatchTogetherService.isRunning()) WatchTogetherService.update(activity, true); // now with the mic
        if (!granted) host.showOsd("Voice chat needs the microphone");
        else if (micPtt) host.showOsd("Hold the mic button to talk");
        else talk("press");
    }

    // ---- views ----

    private int dp(float v) {
        return Math.round(v * density);
    }

    private GradientDrawable rounded(int color, float radiusDp) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(radiusDp));
        return g;
    }

    private static int withAlpha(int color, int alpha) {
        return (color & 0x00FFFFFF) | (alpha << 24);
    }

    // The chat and mic buttons, for the player's top bar (shown only in a room).
    void addButtons(LinearLayout topBar, int iconSize) {
        chatButton = topBarIcon(iconSize, R.drawable.ic_wt_chat, "Room chat");
        chatButton.setId(R.id.wt_chat_button);
        chatButton.setOnClickListener(v -> openTyping());
        micButton = topBarIcon(iconSize, R.drawable.ic_wt_mic_off, "Microphone");
        micButton.setId(R.id.wt_mic_button);
        micButton.setOnTouchListener((v, e) -> {
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    v.setPressed(true);
                    if (!micAllowed()) return true;
                    micHeld = true;
                    talk("down");
                    return true;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    v.setPressed(false);
                    if (micHeld) talk("up");
                    if (e.getActionMasked() == MotionEvent.ACTION_UP) v.performClick();
                    return true;
                default:
                    return true;
            }
        });
        topBar.addView(chatButton);
        topBar.addView(micButton);
    }

    private ImageView topBarIcon(int size, int icon, String label) {
        ImageView b = new ImageView(activity);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(size, size);
        lp.setMargins(10, 0, 10, 0);
        b.setLayoutParams(lp);
        b.setImageResource(icon);
        b.setColorFilter(0xFFFFFFFF);
        b.setPadding(6, 6, 6, 6);
        b.setContentDescription(label);
        b.setVisibility(View.GONE);
        return b;
    }

    // The chat cards, the chat box and the mic badge, over the video.
    void addOverlay(FrameLayout root) {
        overlay = new FrameLayout(activity);
        overlay.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        stack = new LinearLayout(activity);
        stack.setOrientation(LinearLayout.VERTICAL);
        overlay.addView(stack, frame(Gravity.BOTTOM | Gravity.START, dp(16), dp(96)));

        inputRow = new LinearLayout(activity);
        inputRow.setOrientation(LinearLayout.HORIZONTAL);
        inputRow.setGravity(Gravity.CENTER_VERTICAL);
        inputRow.setPadding(dp(6), dp(4), dp(4), dp(4));
        input = new EditText(activity);
        input.setId(R.id.wt_chat_input);
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        // No full-screen landscape editor: it would cover the video and the room.
        input.setImeOptions(EditorInfo.IME_ACTION_SEND | EditorInfo.IME_FLAG_NO_EXTRACT_UI | EditorInfo.IME_FLAG_NO_FULLSCREEN);
        input.setFilters(new InputFilter[] { new InputFilter.LengthFilter(WatchTogetherAction.CHAT_MAX) });
        input.setHint("Message the room");
        input.setTextSize(15);
        input.setBackground(null);
        input.setContentDescription("Chat message");
        input.setOnEditorActionListener((v, actionId, ev) -> {
            boolean enterKey = ev != null && ev.getKeyCode() == android.view.KeyEvent.KEYCODE_ENTER;
            if (enterKey && ev.getAction() != android.view.KeyEvent.ACTION_DOWN) return true;
            if (actionId == EditorInfo.IME_ACTION_SEND || actionId == EditorInfo.IME_ACTION_DONE || enterKey) {
                send();
                return true;
            }
            return false;
        });
        inputRow.addView(input, new LinearLayout.LayoutParams(dp(320), ViewGroup.LayoutParams.WRAP_CONTENT));
        ImageView sendButton = new ImageView(activity);
        sendButton.setImageResource(R.drawable.ic_wt_send);
        sendButton.setPadding(dp(8), dp(8), dp(8), dp(8));
        sendButton.setContentDescription("Send");
        sendButton.setOnClickListener(v -> send());
        inputRow.addView(sendButton, new LinearLayout.LayoutParams(dp(40), dp(40)));
        TextView close = new TextView(activity);
        close.setText("✕");
        close.setTextSize(16);
        close.setGravity(Gravity.CENTER);
        close.setContentDescription("Close the chat");
        close.setOnClickListener(v -> closeTyping());
        inputRow.addView(close, new LinearLayout.LayoutParams(dp(40), dp(40)));
        inputRow.setVisibility(View.GONE);
        // Always the stack's last child, so new messages never take the keyboard's focus away.
        stack.addView(inputRow, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        micBadge = new TextView(activity);
        micBadge.setId(R.id.wt_mic_badge);
        micBadge.setTextSize(13);
        micBadge.setPadding(dp(14), dp(7), dp(14), dp(7));
        micBadge.setVisibility(View.GONE);
        overlay.addView(micBadge, frame(Gravity.TOP | Gravity.END, dp(16), 0));
        ((FrameLayout.LayoutParams) micBadge.getLayoutParams()).topMargin = dp(64);

        root.addView(overlay);
        render();
    }

    private static FrameLayout.LayoutParams frame(int gravity, int side, int bottom) {
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, gravity);
        lp.setMarginStart(side);
        lp.setMarginEnd(side);
        lp.bottomMargin = bottom;
        return lp;
    }

    private void render() {
        if (overlay == null) return;
        stack.removeViews(0, stack.getChildCount() - 1); // all but the chat box
        long now = System.currentTimeMillis();
        List<Message> shown = new ArrayList<>();
        for (int i = messages.size() - 1; i >= 0 && room; i--) {
            Message m = messages.get(i);
            if (typing) {
                if (shown.size() < TYPING_HISTORY) shown.add(0, m);
            } else if (!m.history && now - m.at < VISIBLE_MS && shown.size() < MAX_ON_SCREEN) {
                shown.add(0, m);
            }
        }
        if (typing && shown.isEmpty()) stack.addView(header("NO MESSAGES YET"), stack.getChildCount() - 1);
        for (Message m : shown) stack.addView(card(m), stack.getChildCount() - 1);
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) stack.getLayoutParams();
        lp.gravity = (typing ? Gravity.TOP : Gravity.BOTTOM) | Gravity.START;
        lp.topMargin = typing ? dp(12) : 0;
        lp.bottomMargin = typing ? 0 : dp(96);
        stack.requestLayout();

        inputRow.setBackground(rounded(withAlpha(bg, 0xE6), 12));
        input.setTextColor(text);
        input.setHintTextColor(muted);
        ((ImageView) inputRow.getChildAt(1)).setColorFilter(accent);
        ((TextView) inputRow.getChildAt(2)).setTextColor(muted);

        boolean badge = room && (micOn || now - micChangedAt < MIC_NOTE_MS);
        micBadge.setVisibility(badge ? View.VISIBLE : View.GONE);
        if (badge) {
            SpannableStringBuilder b = new SpannableStringBuilder();
            if (micOn) append(b, "● ", live, false);
            append(b, micOn ? "Mic on" : "Mic off", text, true);
            String hint = micPtt ? (micOn ? "release to stop" : "hold the mic to talk") : (micOn ? "tap the mic to mute" : "tap the mic to talk");
            append(b, "   " + hint, muted, false);
            micBadge.setText(b);
            micBadge.setBackground(rounded(withAlpha(bg, 0xDB), 18));
        }
        if (micButton != null) {
            micButton.setImageResource(micOn ? R.drawable.ic_wt_mic : R.drawable.ic_wt_mic_off);
            micButton.setColorFilter(micOn ? live : 0xFFFFFFFF);
        }
    }

    private static void append(SpannableStringBuilder b, String s, int color, boolean bold) {
        int start = b.length();
        b.append(s);
        b.setSpan(new ForegroundColorSpan(color), start, b.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        if (bold) b.setSpan(new StyleSpan(Typeface.BOLD), start, b.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
    }

    private View header(String title) {
        TextView h = new TextView(activity);
        SpannableStringBuilder b = new SpannableStringBuilder();
        append(b, title, text, true);
        append(b, "     Send with the keyboard  ·  ✕ to close", muted, false);
        h.setText(b);
        h.setTextSize(11);
        h.setLetterSpacing(0.06f);
        h.setPadding(dp(12), dp(6), dp(12), dp(6));
        h.setBackground(rounded(withAlpha(bg, 0xDB), 10));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(6);
        h.setLayoutParams(lp);
        return h;
    }

    private View card(Message m) {
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setBackground(rounded(withAlpha(bg, 0xDB), 10));
        row.setPadding(dp(8), dp(7), dp(12), dp(7));
        boolean system = "system".equals(m.kind);
        if (!system) {
            View bar = new View(activity);
            bar.setBackground(rounded("own".equals(m.kind) ? muted : accent, 1.5f));
            LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(dp(3), ViewGroup.LayoutParams.MATCH_PARENT);
            blp.setMarginEnd(dp(9));
            row.addView(bar, blp);
        } else {
            row.setPadding(dp(12), dp(7), dp(12), dp(7));
        }
        TextView t = new TextView(activity);
        SpannableStringBuilder b = new SpannableStringBuilder();
        if (system) {
            append(b, m.text, muted, false);
            b.setSpan(new StyleSpan(Typeface.ITALIC), 0, b.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            t.setTextSize(13);
        } else {
            append(b, m.name, "own".equals(m.kind) ? text : accent, true);
            append(b, "  " + m.text, text, false);
            t.setTextSize(14);
        }
        t.setText(b);
        t.setMaxWidth(Math.round(activity.getResources().getDisplayMetrics().widthPixels * 0.4f));
        t.setEllipsize(TextUtils.TruncateAt.END);
        t.setMaxLines(4);
        row.addView(t);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(6);
        row.setLayoutParams(lp);
        return row;
    }

    // ---- chat box and mic ----

    private void openTyping() {
        if (!room || pip) return;
        typing = true;
        host.hideControls();
        inputRow.setVisibility(View.VISIBLE);
        render();
        input.requestFocus();
        InputMethodManager imm = (InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null) imm.showSoftInput(input, InputMethodManager.SHOW_IMPLICIT);
    }

    void closeTyping() {
        if (!typing) return;
        typing = false;
        InputMethodManager imm = (InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null) imm.hideSoftInputFromWindow(input.getWindowToken(), 0);
        input.clearFocus();
        inputRow.setVisibility(View.GONE);
        render();
    }

    private void send() {
        String t = input.getText().toString().trim();
        if (!t.isEmpty()) WatchTogetherPlugin.emit("mpv-chat-send", t);
        input.setText("");
        closeTyping();
    }

    private void talk(String state) {
        if ("up".equals(state)) micHeld = false;
        WatchTogetherPlugin.emit("mpv-talk", state);
    }

    // Asks for the mic here: the app's own screen can't show the question while the player is in front.
    private boolean micAllowed() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) return true;
        activity.requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, MIC_PERMISSION_REQUEST);
        return false;
    }

    private static boolean hit(View v, MotionEvent e) {
        if (v.getVisibility() != View.VISIBLE) return false;
        int[] at = new int[2];
        v.getLocationOnScreen(at);
        float x = e.getRawX(), y = e.getRawY();
        return x >= at[0] && x <= at[0] + v.getWidth() && y >= at[1] && y <= at[1] + v.getHeight();
    }
}
