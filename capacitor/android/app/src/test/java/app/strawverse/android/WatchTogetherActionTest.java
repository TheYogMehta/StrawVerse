package app.strawverse.android;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.HashMap;
import java.util.Map;
import org.junit.Test;

public class WatchTogetherActionTest {
    private static Map<String, Object> map(Object... kv) {
        Map<String, Object> m = new HashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put((String) kv[i], kv[i + 1]);
        return m;
    }

    private static WatchTogetherAction parse(Object... kv) {
        return WatchTogetherAction.parse(map(kv));
    }

    @Test
    public void playbackOps() {
        assertEquals("pause", parse("op", "pause").op);
        assertEquals("play", parse("op", "play").op);
        assertEquals("quit", parse("op", "quit").op);
        assertEquals("raise", parse("op", "raise").op);
        WatchTogetherAction seek = parse("op", "seek", "t", 12.5);
        assertEquals("seek", seek.op);
        assertEquals(12.5, seek.number, 0);
        assertEquals(7.0, parse("op", "seek", "t", 7).number, 0); // ints from JSON
    }

    @Test
    public void badPlaybackValuesAreDropped() {
        assertNull(parse("op", "seek", "t", -1.0));
        assertNull(parse("op", "seek", "t", Double.NaN));
        assertNull(parse("op", "seek", "t", Double.POSITIVE_INFINITY));
        assertNull(parse("op", "seek", "t", "10"));
        assertNull(parse("op", "seek"));
        assertNull(parse("op", "speed", "value", 0.1));
        assertNull(parse("op", "speed", "value", 5.0));
        assertNull(parse("op", "speed", "value", "2"));
        assertEquals(2.0, parse("op", "speed", "value", 2.0).number, 0);
        assertEquals(0.25, parse("op", "speed", "value", 0.25).number, 0);
        assertEquals(4.0, parse("op", "speed", "value", 4).number, 0);
        assertNull(parse("op", "loadfile", "url", "x"));
        assertNull(parse("op", 5));
        assertNull(WatchTogetherAction.parse(null));
    }

    @Test
    public void osdText() {
        assertEquals("Speed follows the host (2x)", parse("op", "osd", "text", "Speed follows the host (2x)").text);
        assertEquals(300, parse("op", "osd", "text", "x".repeat(400)).text.length());
        assertNull(parse("op", "osd", "text", 5));
    }

    @Test
    public void chat() {
        WatchTogetherAction a = parse("op", "chat", "kind", "chat", "name", "Ann", "text", "hi");
        assertEquals("chat", a.kind);
        assertEquals("Ann", a.name);
        assertEquals("hi", a.text);
        assertFalse(a.history);
        assertTrue(parse("op", "chat", "kind", "system", "name", "", "text", "x", "history", true).history);
        assertEquals("own", parse("op", "chat", "kind", "own", "name", "Me", "text", "x").kind);
        assertEquals("unknown kinds become chat", "chat", parse("op", "chat", "kind", "weird", "text", "x").kind);
        WatchTogetherAction cut = parse("op", "chat", "name", "A\u0007nn\n", "text", "y".repeat(600));
        assertEquals("control characters are taken out", "Ann", cut.name);
        assertEquals(500, cut.text.length());
        assertEquals("", parse("op", "chat", "text", "x").name);
        assertEquals(64, parse("op", "chat", "name", "n".repeat(100), "text", "x").name.length());
        assertNull(parse("op", "chat", "text", ""));
        assertNull(parse("op", "chat", "text", " \u0001 "));
        assertNull(parse("op", "chat", "text", 5));
    }

    @Test
    public void mic() {
        WatchTogetherAction a = parse("op", "mic", "on", true, "ptt", false);
        assertTrue(a.on);
        assertFalse(a.ptt);
        assertFalse(a.quiet);
        WatchTogetherAction b = parse("op", "mic", "on", "yes", "ptt", true, "quiet", true);
        assertFalse("only true is on", b.on);
        assertTrue(b.ptt);
        assertTrue(b.quiet);
    }

    @Test
    public void room() {
        Map<String, Object> theme = map("accent", "#7C3AED", "text", "#fff", "muted", "#9ca3af", "bg", "#16181f", "live", "red");
        WatchTogetherAction a = parse("op", "room", "on", true, "theme", theme);
        assertTrue(a.on);
        assertArrayEquals(new String[] { "#7c3aed", "#ffffff", "#9ca3af", "#16181f", null }, a.theme);
        WatchTogetherAction off = parse("op", "room", "on", false);
        assertFalse(off.on);
        assertArrayEquals(new String[5], off.theme);
        assertArrayEquals(new String[5], parse("op", "room", "on", true, "theme", "nope").theme);
    }
}
