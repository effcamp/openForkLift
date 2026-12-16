package io.github.effcamp.forklift;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** Installs the waiting update once the app has been out of sight for a while (AppUpdate.whenAway). */
public class UpdateJob extends JobService {
    @Override
    public boolean onStartJob(JobParameters params) {
        if (!AppUpdate.mayInstallNow(this)) return false;
        new Thread(() -> {
            try {
                // Asked again here: the copy below takes a moment and someone may just have opened the app.
                if (AppUpdate.mayInstallNow(this)) AppUpdate.install(getApplicationContext(), false);
            } catch (Exception ignored) { /* the next time the app is left */ }
            jobFinished(params, false);
        }, "app-update").start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return false;
    }
}
