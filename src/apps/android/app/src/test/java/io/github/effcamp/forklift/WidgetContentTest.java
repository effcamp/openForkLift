package io.github.effcamp.forklift;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;

import org.json.JSONObject;
import org.junit.Test;

/** What the Home Screen widget's blocks say for a snapshot (lib/widgets.ts writes it). */
public class WidgetContentTest {
    private static final String TODAY = "2026-10-14";

    private static JSONObject snap() throws Exception {
        return new JSONObject("{\"v\":2,\"today\":\"2026-10-14\",\"weekFrom\":\"2026-10-12\",\"weekUntil\":\"2026-10-19\","
                + "\"days\":[{\"iso\":\"2026-10-14\",\"name\":\"Push\",\"ids\":[\"r1\"],\"done\":true,\"weekday\":\"Wednesday\"},"
                + "{\"iso\":\"2026-10-15\",\"name\":null},{\"iso\":\"2026-10-16\",\"name\":\"Legs\",\"ids\":[\"r2\",\"bad id!\"],\"weekday\":\"Friday\"}],"
                + "\"week\":{\"done\":1,\"planned\":2},"
                + "\"weight\":{\"currentText\":\"86 kg\",\"line\":\"6 kg to go\",\"trend\":[88,87,86]},"
                + "\"records\":{\"month\":3,\"monthLine\":\"3 PRs this month\",\"last\":{\"name\":\"Squat\",\"value\":\"120 kg\"}},"
                + "\"volume\":{\"nowText\":\"12.4k kg\",\"line\":\"+20% vs last week\"},"
                + "\"labels\":{\"nextWorkout\":\"Nächstes Training\",\"today\":\"Heute\"}}");
    }

    @Test
    public void nextWorkoutSkipsTodayOnceDoneAndStartsItsRoutines() throws Exception {
        WidgetContent c = WidgetContent.of("next", snap(), TODAY, "empty");
        assertEquals("Legs", c.value);
        assertEquals("Friday", c.caption);
        assertEquals("forklift://start?r=r2", c.link);
        // A day later the snapshot's "done" no longer counts, and a past day is never next.
        assertEquals("Legs", WidgetContent.of("next", snap(), "2026-10-16", "").value);
        assertEquals("Heute", WidgetContent.of("next", snap(), "2026-10-16", "").caption);
        assertEquals("forklift://home", WidgetContent.of("next", snap(), "2026-10-20", "").link);
    }

    /** A loop after today's session: Push done, Pull next whenever it is trained, Core on Fridays beside it. */
    private static JSONObject loop(String next) throws Exception {
        return new JSONObject("{\"v\":2,\"today\":\"2026-10-14\","
                + "\"days\":[{\"iso\":\"2026-10-14\",\"name\":null},"
                + "{\"iso\":\"2026-10-15\",\"name\":null,\"next\":{\"name\":\"Pull\",\"iso\":\"2026-10-15\",\"weekday\":\"Thursday\",\"ids\":[\"r2\"]}},"
                + "{\"iso\":\"2026-10-16\",\"name\":\"Core\",\"ids\":[\"r3\"],\"weekday\":\"Friday\","
                + "\"next\":{\"name\":\"Pull + Core\",\"iso\":\"2026-10-16\",\"ids\":[\"r2\",\"r3\"]}},"
                + "{\"iso\":\"2026-10-17\",\"name\":null,\"next\":" + PULL + "},"
                + "{\"iso\":\"2026-10-18\",\"name\":\"Legs\",\"ids\":[\"r4\"],\"weekday\":\"Sunday\",\"next\":null}],"
                + "\"next\":" + next + "}");
    }

    private static final String PULL = "{\"name\":\"Pull\",\"iso\":null,\"weekday\":null,\"ids\":[\"r2\"]}";

    @Test
    public void nextInALoopHasNoDayAndIsTheNextDaysOwn() throws Exception {
        JSONObject snap = loop(PULL);
        WidgetContent c = WidgetContent.of("next", snap, TODAY, "");
        assertEquals("Pull", c.value);
        assertEquals("", c.caption);
        assertEquals("forklift://start?r=r2", c.link);
        // The app was not opened since: what Home would say on that day.
        c = WidgetContent.of("next", snap, "2026-10-15", "");
        assertEquals("Pull", c.value);
        assertEquals("Today", c.caption);
        assertEquals("forklift://start?r=r2", c.link);
        assertEquals("forklift://start?r=r2,r3", WidgetContent.of("next", snap, "2026-10-16", "").link);
        // A day off keeps the next one, without a day.
        c = WidgetContent.of("next", snap, "2026-10-17", "");
        assertEquals("Pull", c.value);
        assertEquals("", c.caption);
        assertEquals("Nothing planned", WidgetContent.of("next", snap, "2026-10-18", "").value);
    }

    @Test
    public void nothingNextOnTheDayOfTheSnapshotIsNothingPlanned() throws Exception {
        WidgetContent c = WidgetContent.of("next", loop("null"), TODAY, "");
        assertEquals("Nothing planned", c.value);
        assertEquals("forklift://home", c.link);
    }

    @Test
    public void weightWeekRecordsVolume() throws Exception {
        WidgetContent w = WidgetContent.of("weight", snap(), TODAY, "");
        assertEquals("86 kg", w.value);
        assertEquals("forklift://weigh-in", w.link);
        assertArrayEquals(new double[] {88, 87, 86}, w.trend, 0.001);
        assertEquals("1 / 2", WidgetContent.of("week", snap(), TODAY, "").value);
        // last week's snapshot: nothing done this week yet
        assertEquals("0 / 2", WidgetContent.of("week", snap(), "2026-10-20", "").value);
        // A loop has nothing it is out of: the number alone, with its title.
        JSONObject loop = snap().put("week", new JSONObject("{\"done\":3,\"planned\":0}"));
        assertEquals("3", WidgetContent.of("week", loop, TODAY, "").value);
        assertEquals("This week", WidgetContent.of("week", loop, TODAY, "").title);
        assertEquals("0", WidgetContent.of("week", loop, "2026-10-20", "").value);
        WidgetContent r = WidgetContent.of("records", snap(), TODAY, "");
        assertEquals("3", r.value);
        assertEquals("Squat · 120 kg", r.caption);
        assertEquals("12.4k kg", WidgetContent.of("volume", snap(), TODAY, "").value);
    }

    @Test
    public void noSnapshotAndUnknownKinds() throws Exception {
        WidgetContent c = WidgetContent.of("weight", null, TODAY, "Open ForkLift once");
        assertEquals("Open ForkLift once", c.caption);
        assertEquals("forklift://home", c.link);
        assertEquals("week", WidgetContent.of("nonsense", snap(), TODAY, "").kind);
        assertEquals("week", WidgetContent.of("streak", snap(), TODAY, "").kind);
        assertEquals("week", WidgetContent.defaultSecond("next"));
        assertEquals("next", WidgetContent.defaultSecond("week"));
    }
}
