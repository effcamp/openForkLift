package io.github.effcamp.forklift;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/** What Android's installer answers about an update, and the first moment of the updated app. */
public class UpdateReceiver extends BroadcastReceiver {
    static final String ANSWER = "io.github.effcamp.forklift.UPDATE_ANSWER";
    private static final String CHANNEL_ID = "app-updates";
    static final int NOTE_ID = 0x0D8A;

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) {
            boolean asked = AppUpdate.prefs(ctx).getBoolean("asked", false);
            AppUpdate.prefs(ctx).edit().remove("asked").apply();
            AppUpdate.cancelJob(ctx);
            AppUpdate.clear(ctx);
            // Someone who tapped Update is waiting for the app Android has just closed. Android often
            // opens it again; where it does not, an app may not do so itself from here.
            if (asked && !AppUpdate.visible) sayUpdated(ctx);
            return;
        }
        if (!ANSWER.equals(intent.getAction())) return;
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_SUCCESS) return; // MY_PACKAGE_REPLACED says the rest
        boolean asked = intent.getBooleanExtra("asked", false);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            if (asked && AppUpdatePlugin.confirm(question(intent))) return;
            // Nobody asked for it, so nobody gets a question out of nowhere: the app offers it when
            // it is next opened.
            int id = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1);
            try {
                ctx.getPackageManager().getPackageInstaller().abandonSession(id);
            } catch (Exception ignored) { /* already over */ }
        }
        AppUpdate.prefs(ctx).edit().putLong("refused", intent.getLongExtra("code", 0)).remove("asked").apply();
        AppUpdatePlugin.failed(status, intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
    }

    @SuppressWarnings("deprecation")
    private static Intent question(Intent intent) {
        return intent.getParcelableExtra(Intent.EXTRA_INTENT);
    }

    private static void sayUpdated(Context ctx) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        Intent open = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        if (nm == null || open == null) return;
        nm.createNotificationChannel(new NotificationChannel(CHANNEL_ID, "App updates", NotificationManager.IMPORTANCE_HIGH));
        nm.notify(NOTE_ID, new Notification.Builder(ctx, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_dumbbell)
                .setContentTitle("ForkLift is updated")
                .setContentText("Tap to open version " + AppUpdate.installed(ctx).versionName + ".")
                .setContentIntent(PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_IMMUTABLE))
                .setAutoCancel(true)
                .setTimeoutAfter(10 * 60_000L)
                .build());
    }
}
