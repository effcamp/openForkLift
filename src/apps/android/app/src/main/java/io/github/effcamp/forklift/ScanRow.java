package io.github.effcamp.forklift;

import java.util.HashMap;
import java.util.Map;

/**
 * Which of the camera's reads count while one product after the other is held up (ScanActivity). A code
 * counts once it was read twice within a moment, since a single read of a blurred picture can be another
 * product's; and not again until it was out of sight for a while, however long it is held. Two products
 * in one picture each count on their own.
 */
final class ScanRow {
    static final long GONE_MS = 1500;
    static final long TWICE_MS = 700;

    private final Map<String, Long> counted = new HashMap<>();
    private final Map<String, Long> once = new HashMap<>();

    /** True when this read is a product held up. `now` in ms, of a clock that only goes forward. */
    boolean read(String code, long now) {
        Long seen = counted.get(code);
        if (seen != null && now - seen < GONE_MS) {
            counted.put(code, now);
            return false;
        }
        Long before = once.put(code, now);
        if (before == null || now - before > TWICE_MS) return false;
        once.remove(code);
        counted.put(code, now);
        return true;
    }
}
