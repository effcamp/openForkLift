package io.github.effcamp.forklift.scale;

import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.Locale;

/**
 * What happened between the phone and the tape, for "Copy details". Unlike the scale's (ScaleTrace) it goes over all
 * connections since the app was opened, since a tape ends one every few seconds, and what it repeats ten times a
 * second becomes one line: the first message, the last one, how many, and the longest pause between two. A
 * message nobody knows is always there as it came, and how the last connection began stays, however many follow.
 *
 * In memory only: never written to a file, to Android's log or to a problem report. It has no device's address in it.
 */
final class TapeTrace {
    static final int MAX_LINES = 600;
    static final int BEGINNING = 60;

    private final ScaleClock clock;
    private final long start;
    private final Deque<String> lines = new ArrayDeque<>();
    private int left;
    /** The first lines since the tape was last found. */
    private final List<String> beginning = new ArrayList<>();

    /** The messages that are one line together, and what they have in common: the mode, P or S, and the unit. */
    private String sort;
    private String first;
    private String last;
    private long from;
    private long until;
    private long pause;
    private int many;
    private int empty;

    TapeTrace(ScaleClock clock) {
        this.clock = clock;
        start = clock.now();
    }

    void line(String text) {
        endRun();
        add(at(clock.now()) + "  " + text);
    }

    /** From here on it is another connection. */
    void connection() {
        endRun();
        beginning.clear();
    }

    void message(byte[] data) {
        long now = clock.now();
        boolean nothing = TapeReader.isEmpty(data);
        String text = new String(data, StandardCharsets.ISO_8859_1);
        boolean usual = text.matches("\\*\\d{5};00000;000[01][PS][MI]\\n");
        String shown = TapeReader.readable(text) + (usual ? "" : "   " + ScaleBytes.hex(data));
        String is = nothing ? sort == null ? "" : sort : usual ? text.substring(13) : shown;
        if (sort != null && !sort.isEmpty() && !is.equals(sort)) endRun();
        if (sort == null) {
            from = now;
            pause = many = empty = 0;
            first = last = null;
        } else pause = Math.max(pause, now - until);
        sort = is;
        until = now;
        if (nothing) empty++;
        else {
            many++;
            last = shown;
            if (first == null) first = last;
        }
    }

    private String run() {
        StringBuilder out = new StringBuilder(at(from)).append("  < ").append(first == null ? "(empty)" : first);
        if (many > 1) {
            out.append("  x").append(many).append(" until ").append(at(until).trim());
            if (!last.equals(first)) out.append(", last ").append(last);
            out.append(", longest pause ").append(pause).append(" ms");
        }
        if (empty > 0) out.append(", ").append(empty).append(" empty");
        return out.toString();
    }

    private void endRun() {
        if (sort != null) add(run());
        sort = null;
    }

    private void add(String line) {
        lines.addLast(line);
        if (beginning.size() < BEGINNING) beginning.add(line);
        if (lines.size() <= MAX_LINES) return;
        lines.removeFirst();
        left++;
    }

    private String at(long time) {
        return String.format(Locale.ROOT, "%8.2f", (time - start) / 1000.0);
    }

    /** Somebody else signed in. */
    void clear() {
        lines.clear();
        beginning.clear();
        sort = null;
        left = 0;
    }

    String text() {
        StringBuilder out = new StringBuilder();
        if (!beginning.isEmpty() && !lines.contains(beginning.get(0))) {
            out.append("== How the last connection began ==\n");
            for (String line : beginning) out.append(line).append('\n');
            out.append("== The latest ==\n");
        }
        if (left > 0) out.append("(").append(left).append(" earlier lines are gone)\n");
        for (String line : lines) out.append(line).append('\n');
        if (sort != null) out.append(run()).append('\n');
        return out.toString();
    }
}
