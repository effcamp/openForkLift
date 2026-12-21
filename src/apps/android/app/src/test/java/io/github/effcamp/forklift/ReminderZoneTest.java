package io.github.effcamp.forklift;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.Collections;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** Workout, missed-day and check-in reminders keep their time on the clock in another zone (ReminderZone). */
public class ReminderZoneTest {
    private static final ZoneId HALIFAX = ZoneId.of("America/Halifax");
    private static final ZoneId LISBON = ZoneId.of("Europe/Lisbon");

    private static long at(String date, String time, ZoneId zone) {
        return LocalDateTime.parse(date + "T" + time).atZone(zone).toInstant().toEpochMilli();
    }

    /** As the plugin keeps one: `at` is what JSON makes of a Date. */
    private static JSONObject queued(int id, String date, String time, ZoneId zone) throws Exception {
        String iso = Instant.ofEpochMilli(at(date, time, zone)).toString().replace("Z", ".000Z");
        return new JSONObject().put("id", id).put("title", "Workout day").put("channelId", "own")
                .put("schedule", new JSONObject().put("at", iso).put("allowWhileIdle", true))
                .put("extra", new JSONObject().put("date", date).put("time", time));
    }

    @Test
    public void afterAFlightItRingsAtTheSameTimeOnTheNewClock() throws Exception {
        long now = at("2026-12-18", "22:00", HALIFAX);
        JSONObject n = queued(1001, "2026-12-19", "08:00", HALIFAX);
        ReminderZone.Changes c = ReminderZone.changes(Collections.singletonList(n), now, LISBON);
        assertTrue(c.gone.isEmpty());
        assertEquals(1, c.moved.size());
        JSONObject moved = c.moved.get(0);
        // 08:00 in Lisbon in winter is 08:00 UTC, written with the milliseconds the plugin's reader wants
        assertEquals("2026-12-19T08:00:00.000Z", moved.getJSONObject("schedule").getString("at"));
        assertTrue(moved.getJSONObject("schedule").getBoolean("allowWhileIdle"));
        assertEquals("own", moved.getString("channelId"));
        // and home again: where it was
        ReminderZone.Changes back = ReminderZone.changes(c.moved, now, HALIFAX);
        assertEquals("2026-12-19T12:00:00.000Z", back.moved.get(0).getJSONObject("schedule").getString("at"));
    }

    @Test
    public void oneWhoseTimeHasGoneByThereIsTakenBack() throws Exception {
        // 07:00 in Halifax is 11:00 in Lisbon: today's 08:00 is over
        long now = at("2026-12-18", "07:00", HALIFAX);
        ReminderZone.Changes c = ReminderZone.changes(Arrays.asList(
                queued(1000, "2026-12-18", "08:00", HALIFAX), queued(1001, "2026-12-19", "08:00", HALIFAX)), now, LISBON);
        assertEquals(1, c.gone.size());
        assertEquals(1000, c.gone.get(0).getInt("id"));
        assertEquals(1, c.moved.size());
        assertEquals(1001, c.moved.get(0).getInt("id"));
    }

    @Test
    public void oneTakenBackIsThereAgainWhenTheZoneIs() throws Exception {
        // near a border: 07:45 at home, 08:15 across it, and home again five minutes on
        ZoneId across = ZoneId.of("America/St_Johns"); // half an hour ahead of Halifax
        long now = at("2026-12-18", "07:45", HALIFAX);
        ReminderZone.Changes there = ReminderZone.changes(Collections.singletonList(queued(1000, "2026-12-18", "08:00", HALIFAX)), now, across);
        assertEquals(1, there.gone.size());
        // still there: nothing to do
        ReminderZone.Changes same = ReminderZone.changes(there.gone, now + 60_000, across);
        assertTrue(same.gone.isEmpty() && same.moved.isEmpty());
        ReminderZone.Changes home = ReminderZone.changes(there.gone, now + 300_000, HALIFAX);
        assertEquals(1, home.moved.size());
        assertEquals("2026-12-18T12:00:00.000Z", home.moved.get(0).getJSONObject("schedule").getString("at"));
        assertTrue(!home.moved.get(0).has(ReminderZone.PASSED));
        // home too late: it stays gone, and one the app took back meanwhile does too
        assertTrue(ReminderZone.changes(there.gone, at("2026-12-18", "08:10", HALIFAX), HALIFAX).moved.isEmpty());
        there.gone.get(0).put("cancelled", true);
        assertTrue(ReminderZone.changes(there.gone, now + 300_000, HALIFAX).moved.isEmpty());
    }

    @Test
    public void oneAlreadyShownDoesNotRingAgain() throws Exception {
        // rung at 08:00 in Lisbon; landed in Halifax it is 05:00
        long now = at("2026-12-18", "09:00", LISBON);
        ReminderZone.Changes c = ReminderZone.changes(Collections.singletonList(queued(1000, "2026-12-18", "08:00", LISBON)), now, HALIFAX);
        assertTrue(c.moved.isEmpty());
        assertTrue(c.gone.isEmpty());
    }

    @Test
    public void leavesAloneWhatIsNotAReminderOrNeedsNoMove() throws Exception {
        long now = at("2026-12-18", "07:00", HALIFAX);
        JSONObject other = queued(3000, "2026-12-18", "08:00", HALIFAX);
        other.remove("extra"); // "Still training?" is a moment, not a time on the clock
        JSONObject cancelled = queued(1002, "2026-12-20", "08:00", HALIFAX).put("cancelled", true);
        assertTrue(ReminderZone.changes(Arrays.asList(other, cancelled, null, new JSONObject()), now, LISBON).moved.isEmpty());
        assertTrue(ReminderZone.changes(Collections.singletonList(queued(1001, "2026-12-19", "08:00", HALIFAX)), now, HALIFAX).moved.isEmpty());
    }

    @Test
    public void aTimeTheClocksSkipRingsAsTheDayResumes() throws Exception {
        long now = at("2027-03-13", "12:00", LISBON);
        ReminderZone.Changes c = ReminderZone.changes(Collections.singletonList(queued(1001, "2027-03-14", "02:30", LISBON)), now, HALIFAX);
        // 02:30 becomes 03:30 (UTC-3)
        assertEquals("2027-03-14T06:30:00.000Z", c.moved.get(0).getJSONObject("schedule").getString("at"));
    }

    @Test
    public void theBackgroundCheckMovesWithThem() throws Exception {
        JSONArray entries = new JSONArray()
                .put(new JSONObject().put("date", "2026-12-19").put("time", "20:00").put("at", at("2026-12-19", "20:00", HALIFAX)))
                .put(new JSONObject().put("date", "2026-12-20").put("at", 5L)); // from an older version of the app
        JSONArray moved = ReminderZone.entries(entries, LISBON);
        assertEquals(at("2026-12-19", "20:00", LISBON), moved.getJSONObject(0).getLong("at"));
        assertEquals(5L, moved.getJSONObject(1).getLong("at"));
        assertEquals(0, ReminderZone.entries(null, LISBON).length());
    }
}
