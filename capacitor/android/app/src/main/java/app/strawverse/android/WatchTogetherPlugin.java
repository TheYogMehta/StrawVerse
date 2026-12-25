package app.strawverse.android;

import android.app.Activity;
import android.app.Application;
import android.os.Bundle;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import org.json.JSONObject;

// Watch Together on Android: the room runs in the app's page (gui/src/utils/watchTogether),
// the episode plays in PlayerActivity. This carries actions to the player and its events
// back as {channel, data} (see gui/src/utils/watchTogether/androidBridge.js).
// Nothing here is logged: actions and events carry chat text and playback times.
@CapacitorPlugin(name = "WatchTogether")
public class WatchTogetherPlugin extends Plugin {
    private static volatile WatchTogetherPlugin instance;
    private static String pendingLink;
    private int startedActivities = 0;

    @Override
    public void load() {
        instance = this;
        ((Application) getContext().getApplicationContext()).registerActivityLifecycleCallbacks(
            new Application.ActivityLifecycleCallbacks() {
                @Override
                public void onActivityStarted(Activity a) {
                    startedActivities++;
                }

                @Override
                public void onActivityStopped(Activity a) {
                    startedActivities = Math.max(0, startedActivities - 1);
                    // None of our screens is shown: Android won't let the mic run in the background.
                    if (startedActivities == 0) emit("watch-together-hidden", null);
                }

                @Override
                public void onActivityCreated(Activity a, Bundle b) {}

                @Override
                public void onActivityResumed(Activity a) {}

                @Override
                public void onActivityPaused(Activity a) {}

                @Override
                public void onActivitySaveInstanceState(Activity a, Bundle b) {}

                @Override
                public void onActivityDestroyed(Activity a) {}
            }
        );
    }

    // Any thread. Dropped while the app's page isn't up.
    static void emit(String channel, Object data) {
        WatchTogetherPlugin p = instance;
        if (p == null) return;
        JSObject e = new JSObject();
        e.put("channel", channel);
        if (data != null) e.put("data", data);
        p.notifyListeners("event", e);
    }

    // A strawverse://watch-together/… link: the panel picks it up with takeLink.
    static void setPendingLink(String link) {
        synchronized (WatchTogetherPlugin.class) {
            pendingLink = link;
        }
        emit("watch-together-link", null);
    }

    @PluginMethod
    public void takeLink(PluginCall call) {
        String link;
        synchronized (WatchTogetherPlugin.class) {
            link = pendingLink;
            pendingLink = null;
        }
        JSObject r = new JSObject();
        if (link != null) r.put("link", link);
        call.resolve(r);
    }

    // Keeps the app's page (and with it the room) running behind the player while in a room.
    @PluginMethod
    public void setInRoom(PluginCall call) {
        WatchTogetherService.update(getContext(), Boolean.TRUE.equals(call.getBoolean("inRoom", false)));
        call.resolve();
    }

    @PluginMethod
    public void player(PluginCall call) {
        WatchTogetherAction action = WatchTogetherAction.parse(toMap(call.getObject("action")));
        JSObject r = new JSObject();
        r.put("success", action != null && WatchTogetherPlayer.apply(action, getActivity()));
        call.resolve(r);
    }

    static Map<String, Object> toMap(JSONObject o) {
        if (o == null) return null;
        Map<String, Object> m = new HashMap<>();
        for (Iterator<String> keys = o.keys(); keys.hasNext();) {
            String k = keys.next();
            Object v = o.opt(k);
            if (v instanceof JSONObject) v = toMap((JSONObject) v);
            else if (v == JSONObject.NULL) v = null;
            m.put(k, v);
        }
        return m;
    }
}
