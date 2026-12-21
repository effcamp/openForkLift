package io.github.effcamp.forklift;

import android.app.AlarmManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * The food reminders' alarm (FoodReminders.ring), the tap on a reminder's action (FoodReminders.act),
 * on a snooze length (FoodReminders.snooze) or on More… (FoodReminders.more), and what makes the
 * alarm need setting again: a reboot, this app updated, the phone's time or zone changed, the
 * exact-alarm permission granted or taken. Never exported: only its own PendingIntents and the
 * system reach it.
 */
public class FoodReminderReceiver extends BroadcastReceiver {
    static final String ALARM = "io.github.effcamp.forklift.food.ALARM";
    static final String ACT = "io.github.effcamp.forklift.food.ACT";
    static final String SNOOZE = "io.github.effcamp.forklift.food.SNOOZE";
    static final String MORE = "io.github.effcamp.forklift.food.MORE";

    private interface Work {
        void run() throws Exception;
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (action == null) return;
        final Context ctx = context.getApplicationContext();
        final PendingResult pending = goAsync();
        Work work;
        switch (action) {
            case ALARM:
                work = () -> FoodReminders.ring(ctx);
                break;
            case ACT:
                work = () -> FoodReminders.act(ctx, intent.getIntExtra("id", 0), intent.getStringExtra("key"),
                        intent.getStringExtra("title"), intent.getStringExtra("link"), intent.getStringExtra("calls"));
                break;
            case SNOOZE:
                work = () -> FoodReminders.snooze(ctx, intent.getStringExtra("reminder"), intent.getIntExtra("minutes", 0));
                break;
            case MORE:
                work = () -> FoodReminders.more(ctx, intent.getStringExtra("reminder"));
                break;
            case Intent.ACTION_BOOT_COMPLETED:
            case Intent.ACTION_MY_PACKAGE_REPLACED:
            case Intent.ACTION_TIME_CHANGED:
            case Intent.ACTION_TIMEZONE_CHANGED:
            case AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED:
                work = () -> {
                    FoodReminders.arm(ctx);
                    FoodReminders.scheduleFlush(ctx);
                };
                break;
            default:
                pending.finish();
                return;
        }
        new Thread(() -> {
            try {
                work.run();
            } catch (Exception ignored) {
                /* the next alarm, or the app, sets it right */
            } finally {
                pending.finish();
            }
        }, "food-reminders").start();
    }
}
