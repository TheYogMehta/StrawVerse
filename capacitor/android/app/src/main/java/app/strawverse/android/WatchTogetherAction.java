package app.strawverse.android;

import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// One Watch Together action for the native player, checked the same way as the desktop
// app's mpvCommandsFor (electron/watchTogether.js). Chat names and texts come from other
// people in the room, so they are cut to size and cleaned of control characters.
final class WatchTogetherAction {
    static final int CHAT_MAX = 500;
    static final int NAME_MAX = 64;
    static final int OSD_MAX = 300;
    private static final Pattern CONTROL = Pattern.compile("[\\u0000-\\u001f\\u007f]");
    private static final Pattern HEX = Pattern.compile("^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$");
    private static final String[] THEME_KEYS = { "accent", "text", "muted", "bg", "live" };

    final String op;
    double number; // seek: seconds, speed: rate
    String text = "";
    String name = "";
    String kind = "chat"; // chat, own or system
    boolean history, on, ptt, quiet;
    final String[] theme = new String[THEME_KEYS.length]; // #rrggbb, or null for the default

    private WatchTogetherAction(String op) {
        this.op = op;
    }

    // null when the action is unknown or its values are not allowed.
    static WatchTogetherAction parse(Map<String, Object> a) {
        if (a == null || !(a.get("op") instanceof String)) return null;
        WatchTogetherAction r = new WatchTogetherAction((String) a.get("op"));
        switch (r.op) {
            case "pause":
            case "play":
            case "quit":
            case "raise":
                return r;
            case "seek": {
                Double t = number(a.get("t"));
                if (t == null || t < 0) return null;
                r.number = t;
                return r;
            }
            case "speed": {
                Double v = number(a.get("value"));
                if (v == null || v < 0.25 || v > 4) return null;
                r.number = v;
                return r;
            }
            case "osd":
                if (!(a.get("text") instanceof String)) return null;
                r.text = cut((String) a.get("text"), OSD_MAX);
                return r;
            case "chat": {
                if (!(a.get("text") instanceof String)) return null;
                r.text = clean(a.get("text"), CHAT_MAX);
                if (r.text.trim().isEmpty()) return null;
                Object kind = a.get("kind");
                r.kind = "own".equals(kind) || "system".equals(kind) ? (String) kind : "chat";
                r.name = clean(a.get("name"), NAME_MAX);
                r.history = Boolean.TRUE.equals(a.get("history"));
                return r;
            }
            case "mic":
                r.on = Boolean.TRUE.equals(a.get("on"));
                r.ptt = Boolean.TRUE.equals(a.get("ptt"));
                r.quiet = Boolean.TRUE.equals(a.get("quiet"));
                return r;
            case "room":
                r.on = Boolean.TRUE.equals(a.get("on"));
                if (r.on && a.get("theme") instanceof Map) {
                    Map<?, ?> t = (Map<?, ?>) a.get("theme");
                    for (int i = 0; i < THEME_KEYS.length; i++) r.theme[i] = hexColor(t.get(THEME_KEYS[i]));
                }
                return r;
            default:
                return null;
        }
    }

    private static Double number(Object v) {
        if (!(v instanceof Number)) return null;
        double d = ((Number) v).doubleValue();
        return Double.isNaN(d) || Double.isInfinite(d) ? null : d;
    }

    private static String cut(String s, int max) {
        return s.length() > max ? s.substring(0, max) : s;
    }

    private static String clean(Object v, int max) {
        return v instanceof String ? cut(CONTROL.matcher((String) v).replaceAll(""), max) : "";
    }

    private static String hexColor(Object v) {
        if (!(v instanceof String)) return null;
        Matcher m = HEX.matcher(((String) v).trim());
        if (!m.matches()) return null;
        String h = m.group(1).toLowerCase(Locale.ROOT);
        if (h.length() == 3) h = "" + h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
        return "#" + h;
    }
}
