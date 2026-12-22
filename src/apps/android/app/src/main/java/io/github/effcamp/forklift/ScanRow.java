package io.github.effcamp.forklift;

import java.util.HashMap;
import java.util.Map;

/**
 * Which of the camera's reads count while one product after the other is held up (ScanActivity). A code
 * counts once it was read twice in a row, since a single read of a blurred picture can be another
 * product's; and not again until it was out of sight for a moment, however long it is held.
 */
final class ScanRow {
    static final long GONE_MS = 1500;

    private final Map<String, Long> lastSeen = new HashMap<>();
    private String once;

    /** True when this read is a product held up. `now` in ms, of a clock that only goes forward. */
    boolean read(String code, long now) {
        Long seen = lastSeen.get(code);
        if (seen != null && now - seen < GONE_MS) {
            lastSeen.put(code, now);
            return false;
        }
        if (!code.equals(once)) {
            once = code;
            return false;
        }
        once = null;
        lastSeen.put(code, now);
        return true;
    }
}
