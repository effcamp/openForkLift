package io.github.effcamp.forklift;

import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.os.Build;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * The sideloaded app updating itself (docs/design/APP_UPDATES.md): one downloaded APK, checked, and
 * handed to Android's installer. When to look for one and when it may go in is the page's to say
 * (lib/app-update.ts); this keeps its answer, so the install can also happen with the page gone.
 */
final class AppUpdate {
    private AppUpdate() {}

    private static final int JOB_ID = 0x0D8A;
    /** How long the app has to be out of sight before it may be replaced: the camera, another app or
     *  a look at a message is no reason to lose the screen someone was on. */
    static final long AWAY_MS = 15 * 60_000L;

    /** The app's screen is in front (AppUpdatePlugin). False in a process started for the job alone. */
    static volatile boolean visible = false;

    /* ---------- what is kept ---------- */

    static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences("app-update", Context.MODE_PRIVATE);
    }

    private static File folder(Context ctx) {
        return new File(ctx.getNoBackupFilesDir(), "update");
    }

    static File apk(Context ctx) {
        return new File(folder(ctx), "app.apk");
    }

    static PackageInfo installed(Context ctx) {
        try {
            return ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
        } catch (PackageManager.NameNotFoundException e) {
            throw new IllegalStateException(e);
        }
    }

    @SuppressWarnings("deprecation")
    static long codeOf(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    /** The version waiting to be installed, or 0. */
    static long ready(Context ctx) {
        long code = prefs(ctx).getLong("ready", 0);
        return code > codeOf(installed(ctx)) && apk(ctx).isFile() ? code : 0;
    }

    /** Nothing waits any more: after an update, or before another download. */
    static void clear(Context ctx) {
        File[] files = folder(ctx).listFiles();
        if (files != null) for (File f : files) f.delete();
        prefs(ctx).edit().remove("ready").remove("refused").apply();
    }

    /* ---------- the download ---------- */

    interface Progress {
        void at(long done, long total);
    }

    static boolean urlAllowed(String url, boolean debug) {
        return url != null && (url.startsWith("https://") || (debug && url.startsWith("http://")));
    }

    static String hex(byte[] bytes) {
        StringBuilder s = new StringBuilder();
        for (byte b : bytes) s.append(Character.forDigit((b >> 4) & 15, 16)).append(Character.forDigit(b & 15, 16));
        return s.toString();
    }

    /** Downloads the APK and keeps it only when it is exactly the one asked for. Android itself then
     *  refuses any APK that is not signed with this app's key. */
    static void download(Context ctx, String address, String sha256, long code, Progress progress) throws Exception {
        if (!urlAllowed(address, BuildConfig.DEBUG)) throw new IOException("not an https address");
        clear(ctx);
        File dir = folder(ctx);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("no folder");
        File part = new File(dir, "app.part");
        HttpURLConnection c = (HttpURLConnection) new URL(address).openConnection();
        try {
            c.setConnectTimeout(30_000);
            c.setReadTimeout(30_000);
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            long total = c.getContentLengthLong();
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                byte[] buf = new byte[64 * 1024];
                long done = 0, said = 0;
                for (int n; (n = in.read(buf)) > 0; ) {
                    out.write(buf, 0, n);
                    digest.update(buf, 0, n);
                    done += n;
                    if (done - said >= 512 * 1024) {
                        said = done;
                        progress.at(done, total);
                    }
                }
            }
            if (!hex(digest.digest()).equalsIgnoreCase(sha256)) throw new IOException("the download is damaged");
            PackageInfo info = ctx.getPackageManager().getPackageArchiveInfo(part.getPath(), 0);
            if (info == null || !ctx.getPackageName().equals(info.packageName) || codeOf(info) != code)
                throw new IOException("not the app that was asked for");
            if (!part.renameTo(apk(ctx))) throw new IOException("could not keep the download");
            prefs(ctx).edit().putLong("ready", code).apply();
        } finally {
            c.disconnect();
            part.delete();
        }
    }

    /* ---------- the install ---------- */

    /**
     * Hands the APK to Android. `asked`: the person tapped Update, so a question from Android may be
     * shown, and the app says when it is back. Otherwise it goes in silently or not at all.
     * Android closes the app to replace it. The answer goes to UpdateReceiver.
     */
    static void install(Context ctx, boolean asked) throws IOException {
        File apk = apk(ctx);
        PackageInstaller installer = ctx.getPackageManager().getPackageInstaller();
        // What an install that never ended left behind.
        for (PackageInstaller.SessionInfo old : installer.getMySessions()) {
            try {
                installer.abandonSession(old.getSessionId());
            } catch (Exception ignored) { /* already over */ }
        }
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(ctx.getPackageName());
        params.setSize(apk.length());
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(apk); OutputStream out = session.openWrite("app.apk", 0, apk.length())) {
                byte[] buf = new byte[64 * 1024];
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
                session.fsync(out);
            }
            prefs(ctx).edit().putBoolean("asked", asked).commit();
            // Mutable: the installer adds its answer to it. Explicit: it can only come back here.
            Intent answer = new Intent(ctx, UpdateReceiver.class).setAction(UpdateReceiver.ANSWER).putExtra("asked", asked);
            PendingIntent to = PendingIntent.getBroadcast(ctx, id, answer,
                    PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0));
            session.commit(to.getIntentSender());
        }
    }

    /* ---------- when nobody is looking ---------- */

    /** The page's word on it: whether the app may be replaced at all (not during a workout or a
     *  rest), and from when (at most one a day). */
    static void plan(Context ctx, boolean allowed, long notBefore) {
        prefs(ctx).edit().putBoolean("allowed", allowed).putLong("notBefore", notBefore).apply();
    }

    static boolean mayInstall(boolean allowed, boolean visible, boolean refused, long ready, long now, long notBefore) {
        return allowed && !visible && !refused && ready > 0 && now >= notBefore;
    }

    static boolean mayInstallNow(Context ctx) {
        SharedPreferences p = prefs(ctx);
        long ready = ready(ctx);
        return mayInstall(p.getBoolean("allowed", false), visible, p.getLong("refused", 0) == ready, ready,
                System.currentTimeMillis(), p.getLong("notBefore", 0))
                && ctx.getPackageManager().canRequestPackageInstalls();
    }

    static long delay(long now, long notBefore) {
        return Math.max(AWAY_MS, notBefore - now);
    }

    /** The app went out of sight: install once it has stayed there. */
    static void whenAway(Context ctx) {
        SharedPreferences p = prefs(ctx);
        if (ready(ctx) == 0 || !p.getBoolean("allowed", false)) return;
        JobScheduler jobs = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        long wait = delay(System.currentTimeMillis(), p.getLong("notBefore", 0));
        jobs.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(ctx, UpdateJob.class))
                .setMinimumLatency(wait)
                .setOverrideDeadline(wait + 60 * 60_000L)
                .setPersisted(true)
                .build());
    }

    static void cancelJob(Context ctx) {
        ((JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE)).cancel(JOB_ID);
    }
}
