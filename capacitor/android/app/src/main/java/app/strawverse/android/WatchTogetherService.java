package app.strawverse.android;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import androidx.core.app.NotificationCompat;

// Runs while the app is in a Watch Together room, as calling apps do: the room lives in the
// app's page behind the player, and some phones (OPPO's ColorOS) freeze or close that page
// once it's out of sight, which stops the sync and the voice. Nothing about the room is shown or logged.
public class WatchTogetherService extends Service {
    private static final String CHANNEL_ID = "strawverse_watch_together";
    private static final int NOTIFICATION_ID = 4005;
    private static volatile boolean running;

    // From the room (setInRoom) and after the mic is allowed (to add the mic to the service).
    static void update(Context context, boolean inRoom) {
        Context c = context.getApplicationContext();
        Intent i = new Intent(c, WatchTogetherService.class);
        try {
            if (!inRoom) c.stopService(i);
            else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) c.startForegroundService(i);
            else c.startService(i);
        } catch (RuntimeException e) {
            // Not allowed from the background: the room still works, just without the service.
        }
    }

    static boolean isRunning() {
        return running;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification n = notification();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) startForeground(NOTIFICATION_ID, n, types());
            else startForeground(NOTIFICATION_ID, n);
            running = true;
        } catch (RuntimeException e) {
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    // The mic type only once Android allows the mic: asking for it before throws.
    private int types() {
        int t = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
            t |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
        return t;
    }

    private Notification notification() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Watch Together", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Shown while you're in a Watch Together room");
            ch.setSound(null, null);
            getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_wt_chat)
            .setContentTitle("Watch Together")
            .setContentText("You're in a room")
            .setContentIntent(tap)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopSelf(); // the app was swiped away: the room went with it
    }

    @Override
    public void onDestroy() {
        running = false;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
