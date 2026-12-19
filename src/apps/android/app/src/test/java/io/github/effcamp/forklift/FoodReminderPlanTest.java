package io.github.effcamp.forklift;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** The food reminders' rules (FoodReminderPlan): when each rings, once, and what an answer says. */
public class FoodReminderPlanTest {
    private static final ZoneId HALIFAX = ZoneId.of("America/Halifax");
    private static final ZoneId BERLIN = ZoneId.of("Europe/Berlin");

    private static long at(String date, String time, ZoneId zone) {
        return ZonedDateTime.of(LocalDateTime.parse(date + "T" + time), zone).toInstant().toEpochMilli();
    }

    private static JSONObject reminder(String key, String date, String time) throws Exception {
        return new JSONObject().put("key", key).put("date", date).put("time", time);
    }

    private static JSONArray list(JSONObject... rs) {
        JSONArray a = new JSONArray();
        for (JSONObject r : rs) a.put(r);
        return a;
    }

    @Test
    public void ringsAtTheWallClockTimeOfThePhonesZone() {
        assertEquals(at("2026-12-18", "21:30", HALIFAX), FoodReminderPlan.instantOf("2026-12-18", "21:30", HALIFAX));
        // the same reminder after a flight: 21:30 where the phone now is
        assertEquals(at("2026-12-18", "21:30", BERLIN), FoodReminderPlan.instantOf("2026-12-18", "21:30", BERLIN));
        assertEquals(-1, FoodReminderPlan.instantOf("2026-02-30", "21:30", HALIFAX));
        assertEquals(-1, FoodReminderPlan.instantOf("2026-12-18", "25:00", HALIFAX));
    }

    @Test
    public void aTimeTheClocksSkipRingsAsTheDayResumes() {
        // Halifax goes from 02:00 to 03:00 on 14 March 2027: 02:30 is 03:30, an hour after 01:30
        long half = at("2027-03-14", "01:30", HALIFAX);
        assertEquals(half + 3_600_000L, FoodReminderPlan.instantOf("2027-03-14", "02:30", HALIFAX));
        assertEquals(at("2027-03-14", "03:30", HALIFAX), FoodReminderPlan.instantOf("2027-03-14", "02:30", HALIFAX));
    }

    @Test
    public void dueOnceItsTimeHasComeAndOnlyOnce() throws Exception {
        JSONArray rs = list(reminder("a", "2026-12-18", "21:30"), reminder("b", "2026-12-18", "22:00"));
        long now = at("2026-12-18", "21:30", HALIFAX) + 5_000;
        JSONObject fired = new JSONObject();
        List<JSONObject> due = FoodReminderPlan.due(rs, fired, now, HALIFAX);
        assertEquals(1, due.size());
        assertEquals("a", due.get(0).optString("key"));
        fired.put("a", now);
        assertTrue(FoodReminderPlan.due(rs, fired, now, HALIFAX).isEmpty());
        // a few seconds early is on time
        assertEquals(1, FoodReminderPlan.due(rs, new JSONObject(), at("2026-12-18", "21:30", HALIFAX) - 10_000, HALIFAX).size());
    }

    @Test
    public void theNextAlarmIsTheSoonestStillToGoOut() throws Exception {
        JSONArray rs = list(reminder("b", "2026-12-19", "08:00"), reminder("a", "2026-12-18", "21:30"));
        long now = at("2026-12-18", "10:00", HALIFAX);
        assertEquals(at("2026-12-18", "21:30", HALIFAX), FoodReminderPlan.next(rs, new JSONObject(), now, HALIFAX));
        assertEquals(at("2026-12-19", "08:00", HALIFAX), FoodReminderPlan.next(rs, new JSONObject().put("a", now), now, HALIFAX));
        assertEquals(-1, FoodReminderPlan.next(rs, new JSONObject().put("a", now).put("b", now), now, HALIFAX));
        assertEquals(-1, FoodReminderPlan.next(new JSONArray(), new JSONObject(), now, HALIFAX));
    }

    @Test
    public void afterARebootOneMissedLatelyRingsNowAndAnOldOneNever() throws Exception {
        JSONArray rs = list(reminder("recent", "2026-12-18", "21:30"), reminder("old", "2026-12-18", "08:00"));
        long now = at("2026-12-18", "22:00", HALIFAX);
        JSONObject fired = new JSONObject();
        assertEquals(now, FoodReminderPlan.next(rs, fired, now, HALIFAX));
        assertEquals(List.of("old"), FoodReminderPlan.stale(rs, fired, now, HALIFAX));
        List<JSONObject> due = FoodReminderPlan.due(rs, fired, now, HALIFAX);
        assertEquals(1, due.size());
        assertEquals("recent", due.get(0).optString("key"));
    }

    @Test
    public void remembersWhatWentOutForTwoDays() throws Exception {
        long now = at("2026-12-18", "10:00", HALIFAX);
        JSONObject fired = new JSONObject().put("new", now - 3_600_000L).put("old", now - 3 * 24 * 3_600_000L);
        JSONObject kept = FoodReminderPlan.pruned(fired, now);
        assertTrue(kept.has("new"));
        assertFalse(kept.has("old"));
    }

    private static JSONObject answer(String data) throws Exception {
        return new JSONObject("{\"result\":{\"data\":" + data + "}}");
    }

    @Test
    public void aDoseTakenElsewhereDoesNotRing() throws Exception {
        JSONObject check = new JSONObject().put("kind", "dose").put("supplementId", "s1").put("time", "21:30");
        String stack = "{\"items\":[{\"supplementId\":\"s0\",\"today\":{\"doses\":[]}},"
                + "{\"supplementId\":\"s1\",\"today\":{\"doses\":[{\"time\":\"08:00\",\"taken\":true},{\"time\":\"21:30\",\"taken\":%s}]}}]}";
        assertFalse(FoodReminderPlan.settled(check, answer(String.format(stack, "false"))));
        assertTrue(FoodReminderPlan.settled(check, answer(String.format(stack, "true"))));
        // off the stack, or no longer at that time: nothing to remind
        assertTrue(FoodReminderPlan.settled(check, answer("{\"items\":[]}")));
        assertTrue(FoodReminderPlan.settled(check, answer("{\"items\":[{\"supplementId\":\"s1\",\"today\":{\"doses\":[]}}]}")));
        // no answer, or one it cannot read: it rings
        assertFalse(FoodReminderPlan.settled(check, null));
        assertFalse(FoodReminderPlan.settled(check, new JSONObject("{\"error\":{}}")));
        assertFalse(FoodReminderPlan.settled(check, answer("{}")));
    }

    @Test
    public void aMealWithSomethingInItDoesNotRing() throws Exception {
        JSONObject check = new JSONObject().put("kind", "meal").put("slot", "lunch");
        assertFalse(FoodReminderPlan.settled(check, answer("{\"meals\":[{\"id\":\"lunch\",\"entries\":[]}]}")));
        assertTrue(FoodReminderPlan.settled(check, answer("{\"meals\":[{\"id\":\"lunch\",\"entries\":[{\"id\":\"e\"}]}]}")));
        assertTrue(FoodReminderPlan.settled(check, answer("{\"meals\":[{\"id\":\"dinner\",\"entries\":[]}]}")));
        assertFalse(FoodReminderPlan.settled(check, answer("{}")));
    }

    @Test
    public void whatAnAnswerToATapMeans() {
        assertEquals(FoodReminderPlan.Outcome.SENT, FoodReminderPlan.outcome(200));
        assertEquals(FoodReminderPlan.Outcome.SENT, FoodReminderPlan.outcome(201));
        assertEquals(FoodReminderPlan.Outcome.SENT, FoodReminderPlan.outcome(409));
        assertEquals(FoodReminderPlan.Outcome.RETRY, FoodReminderPlan.outcome(-1));
        assertEquals(FoodReminderPlan.Outcome.RETRY, FoodReminderPlan.outcome(503));
        assertEquals(FoodReminderPlan.Outcome.RETRY, FoodReminderPlan.outcome(429));
        assertEquals(FoodReminderPlan.Outcome.FAILED, FoodReminderPlan.outcome(401));
        assertEquals(FoodReminderPlan.Outcome.FAILED, FoodReminderPlan.outcome(404));
    }

    @Test
    public void notificationIdsAreStableAndApartFromTheAppsOthers() {
        int id = FoodReminderPlan.notificationId("dose:s1:2026-12-18:21:30");
        assertEquals(id, FoodReminderPlan.notificationId("dose:s1:2026-12-18:21:30"));
        assertTrue(id >= 0x4000_0000);
    }
}
