package ch.duartesantos.opennutrition;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

/**
 * The background look at the project site. A newer build is downloaded by itself on Wi-Fi (or any
 * network that is not metered) and checked, and the notification then says "ready, tap to
 * install": one tap opens Android's installer. On mobile data it only says that a new build is out.
 */
public class UpdateWorker extends Worker {

    public UpdateWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        try {
            Updates.Release r = Updates.fetch();
            android.content.Context ctx = getApplicationContext();
            if (!Updates.isNewer(ctx, r)) return Result.success();
            boolean ready = Updates.ready(ctx, r) != null;
            if (!ready && Updates.freeNetwork(ctx)) {
                try {
                    Updates.obtain(ctx, r, null);
                    ready = true;
                } catch (Updates.UpdateException e) {
                    // not this time: the notification says "out" instead of "ready"
                }
            }
            Updates.notifyOnce(ctx, r, ready);
            return Result.success();
        } catch (Updates.UpdateException e) {
            // the next run asks again
            return Result.success();
        }
    }
}
