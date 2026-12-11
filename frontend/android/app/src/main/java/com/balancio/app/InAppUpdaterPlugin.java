package com.balancio.app;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.view.WindowManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Play-Protect-compliant native helper:
 * 1. Uses Android's official system DownloadManager (zero REQUEST_INSTALL_PACKAGES
 *    permission and zero hostile-downloader package-archive intents).
 * 2. Toggles hardware WindowManager.LayoutParams.FLAG_SECURE to block unauthorized
 *    screenshots, screen recorders, and recent-apps thumbnail snooping.
 */
@CapacitorPlugin(name = "InAppUpdater")
public class InAppUpdaterPlugin extends Plugin {

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void setScreenShield(final PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        new Handler(Looper.getMainLooper()).post(() -> {
            Activity activity = getActivity();
            if (activity != null && activity.getWindow() != null) {
                if (enabled) {
                    activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                } else {
                    activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                }
            }
            JSObject res = new JSObject();
            res.put("enabled", enabled);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void downloadAndInstall(final PluginCall call) {
        final String rawUrl = call.getString("url");
        if (rawUrl == null || !rawUrl.startsWith("https://")) {
            call.reject("A secure HTTPS update URL is required.");
            return;
        }

        final Context context = getContext();
        if (context == null) {
            call.reject("Android context unavailable.");
            return;
        }

        final DownloadManager dm = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) {
            call.reject("Android system DownloadManager unavailable.");
            return;
        }

        executor.execute(() -> {
            try {
                String fileName = "Balancio-" + System.currentTimeMillis() + ".apk";
                DownloadManager.Request req = new DownloadManager.Request(Uri.parse(rawUrl))
                    .setTitle("Balancio Update")
                    .setDescription("Official Balancio Android release")
                    .setNotificationVisibility(
                        DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED
                    )
                    .setDestinationInExternalPublicDir(
                        Environment.DIRECTORY_DOWNLOADS,
                        fileName
                    )
                    .setAllowedOverMetered(true)
                    .setAllowedOverRoaming(true);

                final long downloadId = dm.enqueue(req);
                final long startedAt = System.currentTimeMillis();

                while (System.currentTimeMillis() - startedAt < 180_000L) {
                    DownloadManager.Query query = new DownloadManager.Query().setFilterById(downloadId);
                    try (Cursor cursor = dm.query(query)) {
                        if (cursor != null && cursor.moveToFirst()) {
                            int statusIdx = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS);
                            int soFarIdx = cursor.getColumnIndex(
                                DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR
                            );
                            int totalIdx = cursor.getColumnIndex(
                                DownloadManager.COLUMN_TOTAL_SIZE_BYTES
                            );

                            int status = statusIdx >= 0 ? cursor.getInt(statusIdx) : 0;
                            long downloaded = soFarIdx >= 0 ? cursor.getLong(soFarIdx) : 0L;
                            long total = totalIdx >= 0 ? cursor.getLong(totalIdx) : -1L;

                            if (status == DownloadManager.STATUS_FAILED) {
                                throw new Exception("System download failed. Check network connection.");
                            }

                            if (status == DownloadManager.STATUS_SUCCESSFUL) {
                                JSObject doneEvt = new JSObject();
                                doneEvt.put("status", "downloaded");
                                doneEvt.put("downloadedBytes", downloaded > 0 ? downloaded : total);
                                doneEvt.put("totalBytes", total > 0 ? total : downloaded);
                                doneEvt.put("percent", 100);
                                notifyListeners("downloadProgress", doneEvt);

                                new Handler(Looper.getMainLooper()).post(() -> {
                                    openDownloadsUi(context);
                                    JSObject res = new JSObject();
                                    res.put("status", "downloaded_to_system");
                                    res.put("fileName", fileName);
                                    res.put("fileReady", true);
                                    call.resolve(res);
                                });
                                return;
                            }

                            int pct = total > 0
                                ? (int) Math.min(99, Math.round((downloaded * 100.0) / total))
                                : 0;
                            JSObject progress = new JSObject();
                            progress.put("status", "downloading");
                            progress.put("downloadedBytes", downloaded);
                            progress.put("totalBytes", total);
                            progress.put("percent", pct);
                            notifyListeners("downloadProgress", progress);
                        }
                    }
                    Thread.sleep(220L);
                }

                throw new Exception("Download is taking longer than expected — check your notification bar.");
            } catch (Exception err) {
                call.reject(
                    err.getMessage() != null ? err.getMessage() : "System download failed."
                );
            }
        });
    }

    @PluginMethod
    public void installDownloadedApk(final PluginCall call) {
        final Context context = getContext();
        if (context != null) {
            new Handler(Looper.getMainLooper()).post(() -> openDownloadsUi(context));
        }
        JSObject res = new JSObject();
        res.put("status", "downloaded_to_system");
        res.put("fileReady", true);
        call.resolve(res);
    }

    private void openDownloadsUi(Context context) {
        try {
            Intent viewDownloads = new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS);
            viewDownloads.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(viewDownloads);
        } catch (Exception ignored) {
            // System notification in top bar remains available to tap
        }
    }
}
