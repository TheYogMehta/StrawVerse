package app.strawverse.android;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;

import com.getcapacitor.BridgeActivity;

import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import java.io.BufferedReader;
import java.io.File;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class MainActivity extends BridgeActivity {

    private static final String TAG = "StrawVerse";
    private static final int SERVER_PORT = 9545;
    private android.app.AlertDialog permissionDialog;

    private void launchPermissionSettings() {
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
            try {
                android.content.Intent intent = new android.content.Intent(android.provider.Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                android.net.Uri uri = android.net.Uri.fromParts("package", getPackageName(), null);
                intent.setData(uri);
                startActivity(intent);
            } catch (Exception e) {
                android.content.Intent intent = new android.content.Intent(android.provider.Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                startActivity(intent);
            }
        }
    }

    private void startPermissionPolling() {
        new Thread(() -> {
            while (true) {
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                    if (android.os.Environment.isExternalStorageManager()) {
                        runOnUiThread(() -> {
                            if (permissionDialog != null && permissionDialog.isShowing()) {
                                permissionDialog.dismiss();
                            }
                            try {
                                Intent intent = new Intent(MainActivity.this, MainActivity.class);
                                intent.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                                startActivity(intent);
                            } catch (Exception e) {
                                Log.e(TAG, "Failed to auto-resume app: " + e.getMessage());
                            }
                        });
                        break;
                    }
                } else {
                    break;
                }
                try {
                    Thread.sleep(500);
                } catch (InterruptedException e) {
                    break;
                }
            }
        }).start();
    }

    private void showPermissionDialog() {
        if (permissionDialog != null && permissionDialog.isShowing()) return;

        runOnUiThread(() -> {
            android.app.AlertDialog.Builder builder = new android.app.AlertDialog.Builder(MainActivity.this);
            builder.setTitle("Storage Permission Required");
            builder.setMessage("Strawverse requires All Files Access permission to store downloads, databases, and scrapers in public storage. Please grant this permission to continue.");
            builder.setCancelable(false);
            builder.setPositiveButton("Grant Permission", (dialog, which) -> {
                launchPermissionSettings();
                startPermissionPolling();
            });
            permissionDialog = builder.create();
            permissionDialog.show();
        });
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        final Thread.UncaughtExceptionHandler defaultHandler = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler(new Thread.UncaughtExceptionHandler() {
            @Override
            public void uncaughtException(Thread thread, Throwable throwable) {
                Log.e("StrawVerse", "FATAL JAVA CRASH on thread " + thread.getName(), throwable);
                try {
                    java.io.File extStorage = android.os.Environment.getExternalStorageDirectory();
                    java.io.File publicRoot = new java.io.File(extStorage, "Strawverse");
                    java.io.File dataDir = new java.io.File(publicRoot, "data");
                    dataDir.mkdirs();
                    java.io.File logFile = new java.io.File(dataDir, "crash.log");
                    java.io.FileWriter fw = new java.io.FileWriter(logFile, true);
                    java.io.PrintWriter pw = new java.io.PrintWriter(fw);
                    pw.println("\n--- FATAL JAVA CRASH [" + new java.util.Date() + "] thread: " + thread.getName() + " ---");
                    throwable.printStackTrace(pw);
                    pw.flush();
                    pw.close();
                } catch (Exception ignored) {}

                try {
                    java.io.File internalLog = new java.io.File(getFilesDir(), "crash.log");
                    java.io.FileWriter fw = new java.io.FileWriter(internalLog, true);
                    java.io.PrintWriter pw = new java.io.PrintWriter(fw);
                    pw.println("\n--- FATAL JAVA CRASH [" + new java.util.Date() + "] thread: " + thread.getName() + " ---");
                    throwable.printStackTrace(pw);
                    pw.flush();
                    pw.close();
                } catch (Exception ignored) {}

                if (defaultHandler != null) {
                    defaultHandler.uncaughtException(thread, throwable);
                }
            }
        });

        registerPlugin(CloudflareBypassPlugin.class);
        registerPlugin(AppIconPlugin.class);
        registerPlugin(WatchTogetherPlugin.class);
        super.onCreate(savedInstanceState);
        ExitLog.lastExits(this);

        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
            if (!android.os.Environment.isExternalStorageManager()) {
                showPermissionDialog();
            }
        }

        com.getcapacitor.Bridge bridge = getBridge();
        if (bridge != null) {
            // Watch Together voice: the mic only for the app's own page (as on desktop), and
            // straight away once Android allows it, since Capacitor's own prompt can't answer
            // while the player is in front. Never the camera.
            bridge.getWebView().setWebChromeClient(new com.getcapacitor.BridgeWebChromeClient(bridge) {
                @Override
                public void onPermissionRequest(android.webkit.PermissionRequest request) {
                    boolean capture = false;
                    for (String r : request.getResources()) {
                        if (android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)
                                || android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) capture = true;
                    }
                    if (!capture) {
                        super.onPermissionRequest(request); // anything else as before
                        return;
                    }
                    Uri origin = request.getOrigin();
                    boolean ownPage = origin != null
                            && ("127.0.0.1".equals(origin.getHost()) || "localhost".equals(origin.getHost()))
                            && origin.getPort() == SERVER_PORT;
                    for (String r : request.getResources()) {
                        if (!android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) ownPage = false;
                    }
                    if (!ownPage) {
                        request.deny();
                    } else if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.M
                            || checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)
                            == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                        request.grant(request.getResources());
                    } else {
                        super.onPermissionRequest(request);
                    }
                }
            });
            bridge.getWebView().setWebViewClient(new com.getcapacitor.BridgeWebViewClient(bridge) {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    Uri uri = request.getUrl();
                    String scheme = uri.getScheme();
                    String host = uri.getHost();
                    if (scheme != null && (scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https"))) {
                        if (host != null && !host.equals("localhost") && !host.equals("127.0.0.1")) {
                            WebResourceResponse res = fetchNativelyWithHeaders(request);
                            if (res != null) {
                                return res;
                            }
                        }
                    }
                    return super.shouldInterceptRequest(view, request);
                }

                @Override
                public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                    ExitLog.pageGone(MainActivity.this, detail);
                    return super.onRenderProcessGone(view, detail);
                }
            });
        }
        
        new Thread(() -> {
            try {
                if (bridge != null) {
                    java.lang.reflect.Field pluginsField = com.getcapacitor.Bridge.class.getDeclaredField("plugins");
                    pluginsField.setAccessible(true);
                    java.util.Map<String, com.getcapacitor.PluginHandle> plugins = 
                        (java.util.Map<String, com.getcapacitor.PluginHandle>) pluginsField.get(bridge);
                    
                    if (plugins != null) {
                        String globalJS = com.getcapacitor.JSExport.getGlobalJS(this, bridge.getConfig().isLoggingEnabled(), bridge.isDevMode());
                        String bridgeJS = com.getcapacitor.JSExport.getBridgeJS(this);
                        String pluginJS = com.getcapacitor.JSExport.getPluginJS(plugins.values());
                        String localUrlJS = "window.WEBVIEW_SERVER_URL = 'http://127.0.0.1:" + SERVER_PORT + "';";
                        String script = globalJS + "\n\n" + localUrlJS + "\n\n" + bridgeJS + "\n\n" + pluginJS;

                        runOnUiThread(() -> {
                            try {
                                if (androidx.webkit.WebViewFeature.isFeatureSupported(androidx.webkit.WebViewFeature.DOCUMENT_START_SCRIPT)) {
                                    java.util.Set<String> allowedOrigins = new java.util.HashSet<>();
                                    allowedOrigins.add("http://localhost:" + SERVER_PORT);
                                    allowedOrigins.add("http://127.0.0.1:" + SERVER_PORT);
                                    
                                    androidx.webkit.WebViewCompat.addDocumentStartJavaScript(
                                        bridge.getWebView(),
                                        script,
                                        allowedOrigins
                                    );
                                    Log.i(TAG, "Natively injected Capacitor bridge for port " + SERVER_PORT + " via DOCUMENT_START_SCRIPT");
                                } else {
                                    Log.w(TAG, "DOCUMENT_START_SCRIPT is not supported on this device!");
                                }
                            } catch (Exception e) {
                                Log.e(TAG, "Failed to register document start script", e);
                            }
                        });
                    }
                }
            } catch (Exception e) {
                Log.e(TAG, "Failed to natively inject bridge for port 9545", e);
            }
        }).start();

        handleDeepLink(getIntent());
    }

    @Override
    public void onResume() {
        super.onResume();
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
            if (android.os.Environment.isExternalStorageManager()) {
                if (permissionDialog != null && permissionDialog.isShowing()) {
                    permissionDialog.dismiss();
                }
                new Thread(() -> {
                    try {
                        java.io.File extStorage = android.os.Environment.getExternalStorageDirectory();
                        java.io.File publicRoot = new java.io.File(extStorage, "Strawverse");
                        
                        new java.io.File(publicRoot, "data").mkdirs();
                        java.io.File animeFolder = new java.io.File(publicRoot, "Anime");
                        animeFolder.mkdirs();
                        new java.io.File(animeFolder, ".nomedia").createNewFile();
                        
                        java.io.File mangaFolder = new java.io.File(publicRoot, "Manga");
                        mangaFolder.mkdirs();
                        new java.io.File(mangaFolder, ".nomedia").createNewFile();
                        
                        java.io.File cacheFolder = new java.io.File(publicRoot, ".cache");
                        cacheFolder.mkdirs();
                        new java.io.File(cacheFolder, ".nomedia").createNewFile();

                        java.io.File scrapperRoot = new java.io.File(publicRoot, "scrapper");
                        scrapperRoot.mkdirs();
                        new java.io.File(scrapperRoot, ".nomedia").createNewFile();

                        java.io.File scrapperAnime = new java.io.File(scrapperRoot, "Anime");
                        scrapperAnime.mkdirs();

                        java.io.File scrapperManga = new java.io.File(scrapperRoot, "Manga");
                        scrapperManga.mkdirs();

                        java.io.File scrapperIco = new java.io.File(scrapperRoot, "ico");
                        scrapperIco.mkdirs();
                        new java.io.File(scrapperIco, ".nomedia").createNewFile();
                        Log.i(TAG, "Successfully pre-created Strawverse folders in public storage on resume");
                    } catch (Exception e) {
                        Log.e(TAG, "Failed to create public folders on resume: " + e.getMessage());
                    }
                }).start();
            } else {
                showPermissionDialog();
            }
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleDeepLink(intent);
    }

    private void handleDeepLink(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
        Uri uri = intent.getData();
        if (uri == null || !"strawverse".equals(uri.getScheme())) return;

        if ("watch-together".equalsIgnoreCase(uri.getHost())) {
            // The Watch Together panel fills in its join box; it never joins on its own.
            WatchTogetherPlugin.setPendingLink(uri.toString());
            return;
        }

        if ("sync".equalsIgnoreCase(uri.getHost())) {
            String syncKey = uri.getQueryParameter("key");
            if (syncKey != null && !syncKey.trim().isEmpty()) {
                forwardSyncRecover(syncKey.trim());
            } else {
                Log.w(TAG, "Sync deep link received without key parameter: " + uri);
            }
            return;
        }

        if ("anilist".equalsIgnoreCase(uri.getHost())) {
            String token = uri.getQueryParameter("access_token");
            if ((token == null || token.isEmpty()) && uri.getFragment() != null) {
                for (String part : uri.getFragment().split("&")) {
                    int eq = part.indexOf('=');
                    if (eq > 0 && "access_token".equals(part.substring(0, eq))) {
                        token = Uri.decode(part.substring(eq + 1));
                        break;
                    }
                }
            }
            if (token != null && !token.isEmpty()) {
                forwardAniListToken(token);
            } else {
                Log.w(TAG, "AniList deep link received without access_token: " + uri);
            }
            return;
        }

        if ("mangabaka".equalsIgnoreCase(uri.getHost())) {
            String code = uri.getQueryParameter("code");
            if (code != null && !code.isEmpty()) {
                forwardOAuthCodeCallback("/mangabaka/callback", code);
            } else {
                Log.w(TAG, "MangaBaka deep link received without code: " + uri);
            }
            return;
        }

        String code = uri.getQueryParameter("code");
        if (code == null || code.isEmpty()) {
            Log.w(TAG, "Deep link received without code parameter: " + uri);
            return;
        }

        forwardOAuthCodeCallback("/mal/callback", code);
    }

    private void forwardSyncRecover(String syncKey) {
        new Thread(() -> {
            for (int attempt = 0; attempt < 20; attempt++) {
                try {
                    URL url = new URL("http://127.0.0.1:" + SERVER_PORT + "/api/cloud-sync/recover");
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("POST");
                    conn.setRequestProperty("Content-Type", "application/json");
                    conn.setDoOutput(true);
                    conn.setConnectTimeout(3000);
                    conn.setReadTimeout(15000);
                    String body = new org.json.JSONObject().put("syncKey", syncKey).toString();
                    try (java.io.OutputStream os = conn.getOutputStream()) {
                        os.write(body.getBytes("UTF-8"));
                    }
                    int status = conn.getResponseCode();
                    try (InputStream is = (status >= 400 ? conn.getErrorStream() : conn.getInputStream())) {
                        if (is != null) {
                            while (is.read() != -1) { /* drain */ }
                        }
                    } catch (Exception ignored) {}
                    conn.disconnect();
                    Log.i(TAG, "Sync deep link forwarded, HTTP " + status);
                    if (status >= 200 && status < 300) {
                        runOnUiThread(() -> {
                            android.widget.Toast.makeText(
                                MainActivity.this,
                                "Sync account linked!",
                                android.widget.Toast.LENGTH_SHORT
                            ).show();
                            if (getBridge() != null && getBridge().getWebView() != null) {
                                getBridge().getWebView().post(() ->
                                    getBridge().getWebView().evaluateJavascript(
                                        "window.dispatchEvent(new CustomEvent('cloud-sync-linked'))",
                                        null
                                    )
                                );
                            }
                        });
                    }
                    return;
                } catch (Exception e) {
                    Log.w(TAG, "Sync deep link attempt " + (attempt + 1) + " failed: " + e.getMessage());
                    try {
                        Thread.sleep(1500);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        return;
                    }
                }
            }
            Log.e(TAG, "Sync deep link could not be delivered to the local server");
        }, "sync-deep-link-thread").start();
    }

    private void forwardAniListToken(String accessToken) {
        new Thread(() -> {
            for (int attempt = 0; attempt < 20; attempt++) {
                try {
                    URL url = new URL("http://127.0.0.1:" + SERVER_PORT + "/api/anilist/token-callback");
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("POST");
                    conn.setRequestProperty("Content-Type", "application/json");
                    conn.setDoOutput(true);
                    conn.setConnectTimeout(3000);
                    conn.setReadTimeout(15000);
                    String body = new org.json.JSONObject().put("access_token", accessToken).toString();
                    try (java.io.OutputStream os = conn.getOutputStream()) {
                        os.write(body.getBytes("UTF-8"));
                    }
                    int status = conn.getResponseCode();
                    conn.disconnect();
                    Log.i(TAG, "AniList callback forwarded, HTTP " + status);
                    return;
                } catch (Exception e) {
                    try {
                        Thread.sleep(1500);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        return;
                    }
                }
            }
        }).start();
    }

    private void forwardOAuthCodeCallback(String path, String code) {
        new Thread(() -> {
            for (int attempt = 0; attempt < 20; attempt++) {
                try {
                    String encoded = URLEncoder.encode(code, "UTF-8");
                    URL url = new URL("http://127.0.0.1:" + SERVER_PORT + path + "?code=" + encoded);
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setConnectTimeout(3000);
                    conn.setReadTimeout(15000);
                    int status = conn.getResponseCode();
                    try (InputStream is = conn.getInputStream()) {
                        while (is.read() != -1) { /* drain */ }
                    } catch (Exception ignored) {}
                    conn.disconnect();
                    Log.i(TAG, "MAL callback forwarded, HTTP " + status);
                    return;
                } catch (Exception e) {
                    Log.w(TAG, "MAL callback attempt " + (attempt + 1) + " failed: " + e.getMessage());
                    try {
                        Thread.sleep(1500);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        return;
                    }
                }
            }
            Log.e(TAG, "MAL callback could not be delivered to the local server");
        }).start();
    }

    private WebResourceResponse fetchNativelyWithHeaders(WebResourceRequest request) {
        return WebViewRequestHelper.fetchNativelyWithHeaders(getApplicationContext(), request);
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        try {
            DownloadNotificationManager.getInstance(this).cancelNotification();
            DownloadForegroundService.stop(this);
        } catch (Exception e) {
            Log.w(TAG, "Failed to cancel download notification on destroy: " + e.getMessage());
        }
    }
}