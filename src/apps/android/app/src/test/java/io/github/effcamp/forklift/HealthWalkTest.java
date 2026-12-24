package io.github.effcamp.forklift;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.junit.Test;

// #594: a walk's calories and distance from the watch's own records.
public class HealthWalkTest {
    private static final long MIN = 60_000L;
    private static final long FROM = 1_000 * MIN + 20_000, TO = FROM + 30 * MIN;

    private static HealthWalk.Span span(long from, long to, double v) { return new HealthWalk.Span(from, to, v); }

    // A record a minute from minute `a` to `b`, each of `v`.
    private static List<HealthWalk.Span> minutes(long a, long b, double v) {
        List<HealthWalk.Span> out = new ArrayList<>();
        for (long m = a; m < b; m++) out.add(span(m * MIN, (m + 1) * MIN, v));
        return out;
    }

    @Test
    public void minutesAreAddedUpAndSplitAtTheEdges() {
        assertEquals(30 * 5.0, HealthWalk.energy(minutes(900, 1_100, 5), FROM, TO).v, 1e-6);
    }

    @Test
    public void missingMinutesAreMissing() {
        assertNull(HealthWalk.energy(Collections.emptyList(), FROM, TO));
        assertNull(HealthWalk.energy(minutes(900, 1_015, 5), FROM, TO));
        assertNull(HealthWalk.energy(minutes(900, 1_100, 0), FROM, TO));
    }

    @Test
    public void saysHowMuchOfTheWalkItIsOf() {
        HealthWalk.Span most = HealthWalk.energy(minutes(900, 1_028, 5), FROM, TO);
        assertEquals(27 + 2 / 3.0, (most.to - most.from) / (double) MIN, 1e-3);
        assertEquals(5 * (27 + 2 / 3.0), most.v, 1e-3);
    }

    @Test
    public void aLongRecordSaysNothingAboutThePartInTheWalk() {
        assertNull(HealthWalk.energy(Collections.singletonList(span(FROM - 60 * MIN, TO + 60 * MIN, 500)), FROM, TO));
        assertNull(HealthWalk.distance(Collections.singletonList(span(FROM - 60 * MIN, TO + 60 * MIN, 5)), FROM, TO));
    }

    @Test
    public void oneTotalForTheSessionIsNotAddedToItsMinutes() {
        List<HealthWalk.Span> spans = minutes(900, 1_100, 5);
        spans.add(span(FROM, TO, 160));
        assertEquals(160, HealthWalk.energy(spans, FROM, TO).v, 1e-6);
    }

    @Test
    public void aMinuteThatIsThereTwiceCountsOnce() {
        List<HealthWalk.Span> spans = minutes(900, 1_100, 5);
        spans.addAll(minutes(900, 1_100, 5));
        assertEquals(150, HealthWalk.energy(spans, FROM, TO).v, 1e-6);
    }

    @Test
    public void distanceHasNoRecordsForStandingStill() {
        List<HealthWalk.Span> spans = minutes(1_002, 1_010, 0.08);
        spans.addAll(minutes(1_020, 1_025, 0.08));
        assertEquals(13 * 0.08, HealthWalk.distance(spans, FROM, TO), 1e-6);
        assertNull(HealthWalk.distance(Collections.emptyList(), FROM, TO));
    }

    @Test
    public void restIsTheQuietestTenthOfTheDay() {
        List<HealthWalk.Span> day = minutes(0, 480, 1.2);
        day.addAll(minutes(480, 1_000, 1.9));
        day.addAll(minutes(1_000, 1_031, 5));
        assertEquals(1.2, HealthWalk.restPerMinute(day), 1e-6);
    }

    @Test
    public void tooLittleOfTheDaySaysNothingAboutRest() {
        assertNull(HealthWalk.restPerMinute(minutes(400, 1_000, 1.2)));
        assertNull(HealthWalk.restPerMinute(Collections.singletonList(span(0, 1_440 * MIN, 2_400))));
    }
}
