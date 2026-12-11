package com.balancio.app;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "InAppUpdater")
public class InAppUpdaterPlugin extends Plugin {

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile boolean pendingInstallOnResume = false;

    private File getTargetApkFile(Context context) {
        File updatesDir = new File(context.getCacheDir(), "updates");
        if (!updatesDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            updatesDir.mkdirs();
        }
        return new File(updatesDir, "Balancio-update.apk");
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (pendingInstallOnResume) {
            Context context = getContext();
            if (context != null && context.getPackageManager().canRequestPackageInstalls()) {
                File apkFile = getTargetApkFile(context);
                if (apkFile.exists() && apkFile.length() > 500_000) {
                    pendingInstallOnResume = false;
                    try {
                        launchPackageInstaller(context, apkFile);
                        JSObject evt = new JSObject();
                        evt.put("status", "installer_launched");
                        evt.put("percent", 100);
                        notifyListeners("downloadProgress", evt);
                    } catch (Exception ignored) {
                        // User can still tap Install Downloaded Update manually
                    }
                }
            }
        }
    }

    @PluginMethod
    public void downloadAndInstall(final PluginCall call) {
        final String rawUrl = call.getString("url");
        if (rawUrl == null || !rawUrl.startsWith("https://")) {
            call.reject("A valid HTTPS APK URL is required.");
            return;
        }

        final Context context = getContext();
        if (context == null) {
            call.reject("Android context unavailable.");
            return;
        }

        executor.execute(() -> {
            HttpURLConnection connection = null;
            try {
                String currentUrl = rawUrl;
                int redirects = 0;
                while (redirects < 6) {
                    URL url = new URL(currentUrl);
                    connection = (HttpURLConnection) url.openConnection();
                    connection.setInstanceFollowRedirects(false);
                    connection.setConnectTimeout(15_000);
                    connection.setReadTimeout(30_000);
                    connection.setRequestProperty("Accept", "application/octet-stream,*/*");
                    connection.setRequestProperty("User-Agent", "Balancio-Android-Updater/1.0");
                    connection.connect();

                    int code = connection.getResponseCode();
                    if (
                        code == HttpURLConnection.HTTP_MOVED_PERM ||
                        code == HttpURLConnection.HTTP_MOVED_TEMP ||
                        code == HttpURLConnection.HTTP_SEE_OTHER ||
                        code == 307 ||
                        code == 308
                    ) {
                        String location = connection.getHeaderField("Location");
                        connection.disconnect();
                        if (location == null || location.isEmpty()) {
                            throw new Exception("Update redirect missing Location header.");
                        }
                        currentUrl = new URL(url, location).toString();
                        redirects += 1;
                        continue;
                    }

                    if (code < 200 || code >= 300) {
                        connection.disconnect();
                        throw new Exception("Update server returned HTTP " + code);
                    }
                    break;
                }

                if (connection == null) {
                    throw new Exception("Could not open connection to update server.");
                }

                long totalBytes = connection.getContentLengthLong();
                File apkFile = getTargetApkFile(context);
                File tempFile = new File(apkFile.getParentFile(), "Balancio-update.part");
                if (tempFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                }

                long downloadedBytes = 0;
                long lastNotifyMs = 0;
                byte[] buffer = new byte[16 * 1024];

                try (
                    InputStream in = connection.getInputStream();
                    FileOutputStream out = new FileOutputStream(tempFile)
                ) {
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                        downloadedBytes += read;
                        long now = System.currentTimeMillis();
                        if (now - lastNotifyMs >= 120) {
                            lastNotifyMs = now;
                            int pct = totalBytes > 0
                                ? (int) Math.min(99, Math.round((downloadedBytes * 100.0) / totalBytes))
                                : -1;
                            JSObject progress = new JSObject();
                            progress.put("status", "downloading");
                            progress.put("downloadedBytes", downloadedBytes);
                            progress.put("totalBytes", totalBytes);
                            progress.put("percent", pct);
                            notifyListeners("downloadProgress", progress);
                        }
                    }
                    out.flush();
                } finally {
                    connection.disconnect();
                }

                if (tempFile.length() < 500_000) {
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                    throw new Exception("Downloaded package is incomplete. Please try again.");
                }

                if (apkFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    apkFile.delete();
                }
                if (!tempFile.renameTo(apkFile)) {
                    throw new Exception("Could not finalize downloaded APK in app cache.");
                }

                JSObject doneEvt = new JSObject();
                doneEvt.put("status", "downloaded");
                doneEvt.put("downloadedBytes", apkFile.length());
                doneEvt.put("totalBytes", apkFile.length());
                doneEvt.put("percent", 100);
                notifyListeners("downloadProgress", doneEvt);

                new Handler(Looper.getMainLooper()).post(() -> {
                    try {
                        if (!context.getPackageManager().canRequestPackageInstalls()) {
                            pendingInstallOnResume = true;
                            Intent permIntent = new Intent(
                                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + context.getPackageName())
                            );
                            permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            context.startActivity(permIntent);

                            JSObject res = new JSObject();
                            res.put("status", "permission_required");
                            res.put("fileReady", true);
                            call.resolve(res);
                            return;
                        }

                        pendingInstallOnResume = false;
                        launchPackageInstaller(context, apkFile);

                        JSObject res = new JSObject();
                        res.put("status", "installer_launched");
                        res.put("fileReady", true);
                        call.resolve(res);
                    } catch (Exception uiErr) {
                        call.reject("Could not open Android package installer: " + uiErr.getMessage());
                    }
                });
            } catch (Exception err) {
                if (connection != null) {
                    connection.disconnect();
                }
                call.reject(err.getMessage() != null ? err.getMessage() : "In-app update download failed.");
            }
        });
    }

    @PluginMethod
    public void installDownloadedApk(final PluginCall call) {
        final Context context = getContext();
        if (context == null) {
            call.reject("Android context unavailable.");
            return;
        }
        final File apkFile = getTargetApkFile(context);
        if (!apkFile.exists() || apkFile.length() < 500_000) {
            call.reject("No downloaded update found in cache. Tap Update Now to download.");
            return;
        }

        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                if (!context.getPackageManager().canRequestPackageInstalls()) {
                    pendingInstallOnResume = true;
                    Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + context.getPackageName())
                    );
                    permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(permIntent);

                    JSObject res = new JSObject();
                    res.put("status", "permission_required");
                    res.put("fileReady", true);
                    call.resolve(res);
                    return;
                }

                pendingInstallOnResume = false;
                launchPackageInstaller(context, apkFile);

                JSObject res = new JSObject();
                res.put("status", "installer_launched");
                res.put("fileReady", true);
                call.resolve(res);
            } catch (Exception err) {
                call.reject("Could not launch installer: " + err.getMessage());
            }
        });
    }

    private void launchPackageInstaller(Context context, File apkFile) {
        Uri apkUri = FileProvider.getUriForFile(
            context,
            context.getPackageName() + ".fileprovider",
            apkFile
        );
        Intent installIntent = new Intent(Intent.ACTION_VIEW);
        installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
        installIntent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        context.startActivity(installIntent);
    }
}
