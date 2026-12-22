package io.github.effcamp.forklift.scale;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.Locale;

/**
 * What happened between the phone and the scale, for "Copy details": the last connection, and the last
 * one with a weigh-in if that was another. In memory only: never written to a file, to Android's log
 * or to a problem report, since it holds weights.
 */
final class ScaleTrace {
    static final int MAX_LINES = 400;
    private static final int MAX_BEFORE = 30;

    private final ScaleClock clock;
    /** The search since the last connection. */
    private final Deque<String> before = new ArrayDeque<>();
    private List<String> last = new ArrayList<>();
    private List<String> withReading;
    private boolean connected;
    private int left;
    private long start;

    ScaleTrace(ScaleClock clock) {
        this.clock = clock;
        start = clock.now();
    }

    void line(String text) {
        String line = String.format(Locale.ROOT, "%8.2f  %s", (clock.now() - start) / 1000.0, text);
        if (!connected) {
            before.addLast(line);
            if (before.size() > MAX_BEFORE) before.removeFirst();
        } else if (last.size() < MAX_LINES) last.add(line);
        else left++;
    }

    /** From here to connectionOver() is one connection. It begins with how the scale was found. */
    void connection() {
        last = new ArrayList<>(before);
        before.clear();
        connected = true;
        left = 0;
    }

    void connectionOver() {
        if (left > 0) last.add("          (" + left + " more lines)");
        connected = false;
    }

    /** This connection brought a weigh-in: it stays until the next one that does. */
    void reading() {
        withReading = last;
    }

    /** Somebody else signed in: the weights in here are not theirs. */
    void clear() {
        before.clear();
        last = new ArrayList<>();
        withReading = null;
        left = 0;
    }

    String text() {
        StringBuilder out = new StringBuilder();
        if (withReading != null && withReading != last) part(out, "The last connection with a weigh-in", withReading);
        if (!last.isEmpty()) part(out, "The last connection", last);
        if (!before.isEmpty()) part(out, "Since then", before);
        return out.toString();
    }

    private static void part(StringBuilder out, String title, Iterable<String> lines) {
        out.append("== ").append(title).append(" ==\n");
        for (String line : lines) out.append(line).append('\n');
    }
}
