package io.github.effcamp.forklift;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * The phone changed zone: the queued reminders follow it (ReminderZone). After a boot as well, since
 * a change before the first unlock (switched on after a flight) is not told to the app. Never exported.
 */
public class ReminderZoneReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        final Context ctx = context.getApplicationContext();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)) {
            // Here, on the main thread: the plugin's own receiver sets the alarms again there from the
            // same records, so the two take turns, and either order ends the same.
            apply(ctx);
            return;
        }
        if (!Intent.ACTION_TIMEZONE_CHANGED.equals(action)) return;
        final PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                apply(ctx);
            } finally {
                pending.finish();
            }
        }, "reminder-zone").start();
    }

    private static void apply(Context ctx) {
        try {
            ReminderZone.apply(ctx);
        } catch (Exception ignored) {
            /* the app queues them again when it opens */
        }
    }
}
