package io.github.effcamp.forklift;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The phone changed zone: the queued reminders follow it (ReminderZone). Never exported. */
public class ReminderZoneReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !Intent.ACTION_TIMEZONE_CHANGED.equals(intent.getAction())) return;
        final Context ctx = context.getApplicationContext();
        final PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                ReminderZone.apply(ctx);
            } catch (Exception ignored) {
                /* the app queues them again when it opens */
            } finally {
                pending.finish();
            }
        }, "reminder-zone").start();
    }
}
