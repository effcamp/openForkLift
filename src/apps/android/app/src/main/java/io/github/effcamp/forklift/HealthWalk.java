package io.github.effcamp.forklift;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * What a watch measured of one walk (docs/design/WALKS.md), worked out from its own records and tested on
 * the JVM (HealthWalkTest). Some watches save one total for a session; others save none, only the
 * energy of every minute of the day, rest included. Health Connect's own totals are not used: where a
 * record is missing they put in an estimate of theirs, and here missing has to stay missing.
 */
final class HealthWalk {
    private HealthWalk() {}

    /** One record: from and to in ms, and its amount. */
    static final class Span {
        final long from, to;
        final double v;

        Span(long from, long to, double v) { this.from = from; this.to = to; this.v = v; }
    }

    private static final long MINUTE = 60_000L;
    // A longer record says nothing about the part of it that is in the walk.
    private static final long SHORT = 5 * MINUTE;
    // How much of the walk the records have to cover. The minutes of a watch don't start with the walk.
    private static final double WHOLE = 0.9;
    // How much of a day has to be there to say what resting costs, and which of its minutes are rest.
    private static final double DAY_HOURS = 12;
    private static final double REST_SHARE = 0.1;

    /** The energy in [from, to], as long as the part of it the records are of, or null when they don't cover it. */
    static Span energy(List<Span> spans, long from, long to) {
        // One record for the whole session, if there is one: small ones beside it say the same again.
        Span one = null;
        for (Span s : spans) {
            if (shared(s, from, to) < WHOLE * (to - from) || shared(s, from, to) < WHOLE * (s.to - s.from)) continue;
            if (one == null || shared(s, from, to) > shared(one, from, to)) one = s;
        }
        if (one != null) return new Span(from, from + shared(one, from, to), part(one, from, to));
        double sum = 0;
        long covered = 0;
        for (Span s : pieces(spans, from, to)) {
            sum += s.v;
            covered += s.to - s.from;
        }
        return covered >= WHOLE * (to - from) && sum > 0 ? new Span(from, from + covered, sum) : null;
    }

    /** The distance in [from, to], or null without any: nobody saves the minutes of standing still. */
    static Double distance(List<Span> spans, long from, long to) {
        double sum = 0;
        for (Span s : pieces(spans, from, to)) sum += s.v;
        return sum > 0 ? sum : null;
    }

    /**
     * What this body burns a minute at rest, by the same watch: the quietest tenth of the day around the
     * walk, night included. Null when too little of the day is there to tell.
     */
    static Double restPerMinute(List<Span> spans) {
        List<Span> small = new ArrayList<>();
        double all = 0;
        for (Span s : spans) {
            if (s.to <= s.from || s.to - s.from > SHORT || !(s.v > 0)) continue;
            small.add(s);
            all += s.to - s.from;
        }
        if (all < DAY_HOURS * 60 * MINUTE) return null;
        small.sort(Comparator.comparingDouble(HealthWalk::perMinute));
        double seen = 0;
        for (Span s : small) {
            seen += s.to - s.from;
            if (seen >= REST_SHARE * all) return perMinute(s);
        }
        return null;
    }

    private static double perMinute(Span s) { return s.v * MINUTE / (s.to - s.from); }

    private static long shared(Span s, long from, long to) { return Math.max(0, Math.min(s.to, to) - Math.max(s.from, from)); }

    private static double part(Span s, long from, long to) { return s.v * shared(s, from, to) / (s.to - s.from); }

    // The parts of the records that lie in [from, to], each moment once, oldest first.
    private static List<Span> pieces(List<Span> spans, long from, long to) {
        List<Span> sorted = new ArrayList<>(spans);
        sorted.sort(Comparator.comparingLong(s -> s.from));
        List<Span> out = new ArrayList<>();
        long at = from;
        for (Span s : sorted) {
            long in = shared(s, from, to);
            if (in <= 0 || (s.to - s.from > SHORT && in < WHOLE * (s.to - s.from))) continue;
            long a = Math.max(s.from, at), b = Math.min(s.to, to);
            if (b <= a) continue;
            out.add(new Span(a, b, part(s, a, b)));
            at = b;
        }
        return out;
    }
}
