package io.github.effcamp.forklift;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.Context;

/**
 * Sends the food reminders' taps that found no connection (FoodReminders.flush), once there is
 * one. Taps still waiting after it (the server down) make Android run it again later.
 */
public class FoodReminderJob extends JobService {
    private volatile Thread worker;

    @Override
    public boolean onStartJob(JobParameters params) {
        final Context ctx = getApplicationContext();
        worker = new Thread(() -> {
            boolean again = false;
            try {
                again = FoodReminders.flush(ctx);
            } catch (Exception ignored) {
                again = true;
            }
            jobFinished(params, again);
        }, "food-reminders-send");
        worker.start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        Thread t = worker;
        if (t != null) t.interrupt();
        return true; // what was not sent waits for the next run
    }
}
