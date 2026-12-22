package io.github.effcamp.forklift.scale;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/** A clock the test turns itself: nothing happens "later" until it does. */
final class TestClock implements ScaleClock {
    private static final class Due {
        long at;
        long order;
        Runnable work;
    }

    private long now = 1_000;
    private long order;
    private final List<Due> due = new ArrayList<>();
    long unix = 1_800_000_000L;

    @Override
    public long now() {
        return now;
    }

    @Override
    public long unixSeconds() {
        return unix + now / 1000;
    }

    @Override
    public Runnable later(long ms, Runnable work) {
        Due d = new Due();
        d.at = now + ms;
        d.order = order++;
        d.work = work;
        due.add(d);
        return () -> due.remove(d);
    }

    /** Lets this much time go by, with everything that falls into it. */
    void pass(long ms) {
        long end = now + ms;
        for (;;) {
            Due next = due.stream().filter(d -> d.at <= end)
                    .min(Comparator.<Due>comparingLong(d -> d.at).thenComparingLong(d -> d.order)).orElse(null);
            if (next == null) break;
            due.remove(next);
            now = Math.max(now, next.at);
            next.work.run();
        }
        now = end;
    }

    /** How much is still waiting to happen. */
    int waiting() {
        return due.size();
    }
}
