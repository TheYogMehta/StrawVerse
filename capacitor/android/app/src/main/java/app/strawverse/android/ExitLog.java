package app.strawverse.android;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Environment;
import android.webkit.RenderProcessGoneDetail;
import java.io.File;
import java.io.FileWriter;
import java.util.Date;
import java.util.List;

// Why the app or its page was closed, next to the Java crashes in Strawverse/data/crash.log:
// Android closes the whole app when the page goes, and some phones close apps on their own.
final class ExitLog {
    private ExitLog() {}

    static void write(Context c, String text) {
        try {
            File dir = new File(new File(Environment.getExternalStorageDirectory(), "Strawverse"), "data");
            dir.mkdirs();
            try (FileWriter w = new FileWriter(new File(dir, "crash.log"), true)) {
                w.write("\n--- " + new Date() + " ---\n" + text + "\n");
            }
        } catch (Exception ignored) {}
    }

    static void pageGone(Context c, RenderProcessGoneDetail d) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        write(c, "PAGE GONE didCrash=" + d.didCrash() + " rendererPriorityAtExit=" + d.rendererPriorityAtExit()
            + " (0 waived, 1 bound, 2 important) inRoomService=" + WatchTogetherService.isRunning());
    }

    // Android's own record of how the app's last runs ended (phones that close apps often say why here).
    static void lastExits(Context c) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return;
        try {
            SharedPreferences prefs = c.getSharedPreferences("wt_diag", Context.MODE_PRIVATE);
            long seen = prefs.getLong("seen", 0), newest = seen;
            List<ApplicationExitInfo> exits = c.getSystemService(ActivityManager.class).getHistoricalProcessExitReasons(null, 0, 5);
            StringBuilder sb = new StringBuilder();
            for (ApplicationExitInfo e : exits) {
                if (e.getTimestamp() <= seen) continue;
                newest = Math.max(newest, e.getTimestamp());
                sb.append("EXIT at ").append(new Date(e.getTimestamp()))
                    .append(" process=").append(e.getProcessName())
                    .append(" reason=").append(e.getReason())
                    .append(" status=").append(e.getStatus())
                    .append(" importance=").append(e.getImportance())
                    .append(" pssKb=").append(e.getPss())
                    .append(" description=").append(e.getDescription()).append('\n');
            }
            if (sb.length() > 0) write(c, sb.toString());
            prefs.edit().putLong("seen", newest).apply();
        } catch (Exception ignored) {}
    }
}
