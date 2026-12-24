package io.github.effcamp.forklift.scale;

import java.util.ArrayDeque;
import java.util.Deque;

/**
 * How often the app has started to look. Android allows an app five starts in half a minute and stays silent
 * about the sixth, whoever in the app asks: so the scale and the tape count together.
 */
final class ScanStarts {
    static final int MOST = 4;
    static final long IN_MS = 31_000;

    private final ScaleClock clock;
    private final Deque<Long> starts = new ArrayDeque<>();

    ScanStarts(ScaleClock clock) {
        this.clock = clock;
    }

    /** How long until another one may start, with this many in half a minute. */
    long wait(int most) {
        long now = clock.now();
        while (!starts.isEmpty() && now - starts.peekFirst() >= IN_MS) starts.removeFirst();
        int tooMany = starts.size() - most;
        if (tooMany < 0) return 0;
        for (long at : starts) if (tooMany-- == 0) return IN_MS - (now - at);
        return 0;
    }

    void add() {
        starts.addLast(clock.now());
    }
}
