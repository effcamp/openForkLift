package io.github.effcamp.forklift.scale;

import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

/** The phone's own time, and "later" on the main thread. */
final class PhoneClock implements ScaleClock {
    private final Handler main = new Handler(Looper.getMainLooper());

    @Override
    public long now() {
        return SystemClock.elapsedRealtime();
    }

    @Override
    public long unixSeconds() {
        return System.currentTimeMillis() / 1000L;
    }

    @Override
    public Runnable later(long ms, Runnable work) {
        main.postDelayed(work, ms);
        return () -> main.removeCallbacks(work);
    }
}
