package app.strawverse.android;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Settings > Theme on Android: switches between the launcher icons in AndroidManifest.xml
// (one activity-alias each) and pins a home screen shortcut with the user's own image.
// Android has no way to use an arbitrary image as the app's own launcher icon.
@CapacitorPlugin(name = "AppIcon")
public class AppIconPlugin extends Plugin {
    private static final String[] ICONS = { "Default", "Red", "Blue", "Purple", "Green" };

    private ComponentName alias(String name) {
        return new ComponentName(getContext(), AppIconPlugin.class.getPackage().getName() + ".Icon" + name);
    }

    @PluginMethod
    public void getIcon(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        String current = "default";
        for (String name : ICONS) {
            if (!name.equals("Default")
                    && pm.getComponentEnabledSetting(alias(name)) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
                current = name.toLowerCase();
            }
        }
        JSObject ret = new JSObject();
        ret.put("icon", current);
        call.resolve(ret);
    }

    @PluginMethod
    public void setIcon(PluginCall call) {
        String wanted = call.getString("icon", "default");
        String match = null;
        for (String name : ICONS) {
            if (name.equalsIgnoreCase(wanted)) match = name;
        }
        if (match == null) {
            call.reject("Unknown icon: " + wanted);
            return;
        }
        try {
            PackageManager pm = getContext().getPackageManager();
            // Enable the new one first, so there is always a launcher entry.
            pm.setComponentEnabledSetting(alias(match),
                    PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP);
            for (String name : ICONS) {
                if (name.equals(match)) continue;
                pm.setComponentEnabledSetting(alias(name),
                        PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not change the launcher icon: " + e.getMessage());
        }
    }

    @PluginMethod
    public void pinShortcut(PluginCall call) {
        Context context = getContext();
        String image = call.getString("image");
        String label = call.getString("label", "StrawVerse");
        if (image == null || image.isEmpty()) {
            call.reject("No image given");
            return;
        }
        if (!ShortcutManagerCompat.isRequestPinShortcutSupported(context)) {
            call.reject("Your launcher can't add shortcuts.");
            return;
        }
        int comma = image.indexOf(',');
        if (image.startsWith("data:") && comma > 0) image = image.substring(comma + 1);

        Bitmap bitmap;
        try {
            byte[] bytes = Base64.decode(image, Base64.DEFAULT);
            bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        } catch (IllegalArgumentException e) {
            bitmap = null;
        }
        if (bitmap == null) {
            call.reject("Could not read that image.");
            return;
        }
        int max = Math.max(48, Math.min(ShortcutManagerCompat.getIconMaxWidth(context),
                ShortcutManagerCompat.getIconMaxHeight(context)));
        if (bitmap.getWidth() > max || bitmap.getHeight() > max) {
            bitmap = Bitmap.createScaledBitmap(bitmap, max, max, true);
        }

        Intent intent = new Intent(context, MainActivity.class)
                .setAction(Intent.ACTION_MAIN)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ShortcutInfoCompat shortcut = new ShortcutInfoCompat.Builder(context, "custom-icon-" + System.currentTimeMillis())
                .setShortLabel(label)
                .setIcon(IconCompat.createWithAdaptiveBitmap(bitmap))
                .setIntent(intent)
                .build();
        boolean requested = ShortcutManagerCompat.requestPinShortcut(context, shortcut, null);
        JSObject ret = new JSObject();
        ret.put("requested", requested);
        call.resolve(ret);
    }
}
