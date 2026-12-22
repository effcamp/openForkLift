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
    public void saysATimeAsAmPm() {
        assertEquals("12:00\u00a0AM", FoodReminderPlan.clockText(at("2026-12-18", "00:00", HALIFAX), HALIFAX));
        assertEquals("12:05\u00a0AM", FoodReminderPlan.clockText(at("2026-12-18", "00:05", HALIFAX), HALIFAX));
        assertEquals("9:07\u00a0AM", FoodReminderPlan.clockText(at("2026-12-18", "09:07:59", BERLIN), BERLIN));
        assertEquals("12:00\u00a0PM", FoodReminderPlan.clockText(at("2026-12-18", "12:00", BERLIN), BERLIN));
        assertEquals("10:00\u00a0PM", FoodReminderPlan.clockText(at("2026-12-18", "22:00", HALIFAX), HALIFAX));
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
        List<JSONObject> due = FoodReminderPlan.due(rs, fired, now, HALIFAX);
        assertEquals(1, due.size());
        assertEquals("recent", due.get(0).optString("key"));
    }

    @Test
    public void remembersWhatWentOutForTwoDays() throws Exception {
        long now = at("2026-12-18", "10:00", HALIFAX);
        JSONObject fired = new JSONObject().put("new", now - 3_600_000L).put("old", now - 3 * 24 * 3_600_000L);
        JSONObject kept = FoodReminderPlan.pruned(fired, new JSONArray(), now);
        assertTrue(kept.has("new"));
        assertFalse(kept.has("old"));
    }

    @Test
    public void aClockThatRanAheadAndWasSetBackRingsWhatItPassedOnceAndNothingTwice() throws Exception {
        JSONArray rs = list(reminder("rang", "2026-12-22", "08:00"), reminder("passed", "2026-12-22", "20:00"),
                reminder("ahead", "2026-12-26", "12:00"));
        JSONObject fired = new JSONObject().put("rang", at("2026-12-22", "08:00", HALIFAX));
        // four days on, one rings there: what went by is not taken for gone out
        long ahead = at("2026-12-26", "12:00", HALIFAX);
        fired = FoodReminderPlan.pruned(fired, rs, ahead);
        List<JSONObject> due = FoodReminderPlan.due(rs, fired, ahead, HALIFAX);
        assertEquals(1, due.size());
        assertEquals("ahead", due.get(0).optString("key"));
        fired.put("ahead", ahead);
        // and back, an hour after the first one rang
        long back = at("2026-12-22", "09:00", HALIFAX);
        fired = FoodReminderPlan.pruned(fired, rs, back);
        assertTrue(FoodReminderPlan.due(rs, fired, back, HALIFAX).isEmpty());
        assertEquals(at("2026-12-22", "20:00", HALIFAX), FoodReminderPlan.next(rs, fired, back, HALIFAX));
        fired.put("passed", at("2026-12-22", "20:00", HALIFAX));
        assertEquals(-1, FoodReminderPlan.next(rs, FoodReminderPlan.pruned(fired, rs, at("2026-12-26", "11:00", HALIFAX)), at("2026-12-26", "11:00", HALIFAX), HALIFAX));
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

    /** The 23:30 dose of the 18th, as the app hands it over. */
    private static JSONObject lateDose() throws Exception {
        return reminder("dose:s1:2026-12-18:23:30", "2026-12-18", "23:30")
                .put("snooze", new JSONArray("[{\"minutes\":15,\"label\":\"15\"},{\"minutes\":30,\"label\":\"30\"},{\"minutes\":60,\"label\":\"60\"}]"))
                .put("check", new JSONObject().put("proc", "food.stack.list").put("input", new JSONObject().put("date", "2026-12-18"))
                        .put("kind", "dose").put("supplementId", "s1").put("time", "23:30"));
    }

    @Test
    public void aSnoozedDoseRingsAgainOnceAfterTheDelay() throws Exception {
        long tap = at("2026-12-18", "12:05", HALIFAX);
        JSONObject r = reminder("a", "2026-12-18", "12:00");
        JSONObject snoozed = FoodReminderPlan.snooze(new JSONObject(), r, 30, tap);
        long again = tap + 30 * 60_000L;
        assertEquals(again, FoodReminderPlan.nextSnoozed(snoozed, tap));
        assertTrue(FoodReminderPlan.dueSnoozed(snoozed, again - 60_000).isEmpty());
        List<JSONObject> due = FoodReminderPlan.dueSnoozed(snoozed, again);
        assertEquals(1, due.size());
        assertEquals("a", due.get(0).optString("key"));
        // gone out: nothing left to ring
        JSONObject left = FoodReminderPlan.stillSnoozed(snoozed, again);
        assertEquals(0, left.length());
        assertEquals(-1, FoodReminderPlan.nextSnoozed(left, again));
        // the schedule's own reminder went out at 12:00 and stays gone out
        assertTrue(FoodReminderPlan.due(list(r), new JSONObject().put("a", tap), again, HALIFAX).isEmpty());
    }

    @Test
    public void aSnoozedDoseRingsAfterTheClockRanAheadAndWasSetBack() throws Exception {
        long tap = at("2026-12-18", "12:05", HALIFAX);
        JSONObject snoozed = FoodReminderPlan.snooze(new JSONObject(), reminder("a", "2026-12-18", "12:00"), 30, tap);
        // 28 hours ahead the alarm goes off: too old to ring, and not forgotten
        long ahead = tap + 28 * 3_600_000L;
        assertTrue(FoodReminderPlan.dueSnoozed(snoozed, ahead).isEmpty());
        JSONObject left = FoodReminderPlan.stillSnoozed(snoozed, ahead);
        assertEquals(-1, FoodReminderPlan.nextSnoozed(left, ahead));
        assertEquals(tap + 30 * 60_000L, FoodReminderPlan.nextSnoozed(left, tap + 60_000L));
        // days later it is gone for good
        assertEquals(0, FoodReminderPlan.stillSnoozed(snoozed, tap + 72 * 3_600_000L).length());
    }

    @Test
    public void snoozingAgainReplacesTheEarlierSnooze() throws Exception {
        long tap = at("2026-12-18", "12:05", HALIFAX);
        JSONObject once = FoodReminderPlan.snooze(new JSONObject(), reminder("a", "2026-12-18", "12:00"), 15, tap);
        JSONObject twice = FoodReminderPlan.snooze(once, reminder("a", "2026-12-18", "12:00"), 60, tap + 1_000);
        assertEquals(1, twice.length());
        assertEquals(tap + 1_000 + 3_600_000L, FoodReminderPlan.nextSnoozed(twice, tap));
        // another dose's snooze stands beside it, and the soonest is next
        JSONObject both = FoodReminderPlan.snooze(twice, reminder("b", "2026-12-18", "12:00"), 15, tap);
        assertEquals(2, both.length());
        assertEquals(tap + 900_000L, FoodReminderPlan.nextSnoozed(both, tap));
        assertEquals(1, FoodReminderPlan.stillSnoozed(both, tap + 900_000L).length());
    }

    @Test
    public void aSnoozeMissedWhileThePhoneWasOffRingsLatelyOrNever() throws Exception {
        long tap = at("2026-12-18", "12:00", HALIFAX);
        JSONObject snoozed = FoodReminderPlan.snooze(new JSONObject(), reminder("a", "2026-12-18", "12:00"), 15, tap);
        long soonAfter = tap + 3_600_000L;
        assertEquals(soonAfter, FoodReminderPlan.nextSnoozed(snoozed, soonAfter));
        assertEquals(1, FoodReminderPlan.dueSnoozed(snoozed, soonAfter).size());
        long muchLater = tap + 6 * 3_600_000L;
        assertEquals(-1, FoodReminderPlan.nextSnoozed(snoozed, muchLater));
        assertTrue(FoodReminderPlan.dueSnoozed(snoozed, muchLater).isEmpty());
    }

    @Test
    public void aDoseSnoozedPastMidnightIsStillTheDayBefores() throws Exception {
        long tap = at("2026-12-18", "23:31", HALIFAX);
        JSONObject snoozed = FoodReminderPlan.snooze(new JSONObject(), lateDose(), 60, tap);
        JSONObject again = FoodReminderPlan.dueSnoozed(snoozed, at("2026-12-19", "00:31", HALIFAX)).get(0);
        // it asks about the 18th, and its key is the 18th's: the 19th's own dose is another reminder
        assertEquals("dose:s1:2026-12-18:23:30", again.optString("key"));
        assertEquals("2026-12-18", again.getJSONObject("check").getJSONObject("input").optString("date"));
    }

    @Test
    public void aSnoozedDoseTakenElsewhereStaysSilent() throws Exception {
        long tap = at("2026-12-18", "23:31", HALIFAX);
        JSONObject snoozed = FoodReminderPlan.snooze(new JSONObject(), lateDose(), 15, tap);
        JSONObject check = FoodReminderPlan.dueSnoozed(snoozed, tap + 900_000L).get(0).getJSONObject("check");
        String stack = "{\"items\":[{\"supplementId\":\"s1\",\"today\":{\"doses\":[{\"time\":\"23:30\",\"taken\":%s}]}}]}";
        assertTrue(FoodReminderPlan.settled(check, answer(String.format(stack, "true"))));
        assertFalse(FoodReminderPlan.settled(check, answer(String.format(stack, "false"))));
    }

    private static JSONObject dose(String key, String supplementId) throws Exception {
        return reminder(key, "2026-12-18", "12:00")
                .put("check", new JSONObject().put("kind", "dose").put("supplementId", supplementId).put("time", "12:00"));
    }

    @Test
    public void takenInTheAppRescheduledOrSwitchedOffEndsTheSnooze() throws Exception {
        long tap = at("2026-12-18", "12:00", HALIFAX);
        JSONObject snoozed = FoodReminderPlan.snooze(new JSONObject(), dose("a", "s1"), 15, tap);
        snoozed = FoodReminderPlan.snooze(snoozed, dose("b", "s2"), 15, tap);
        JSONArray both = new JSONArray().put("dose:s1:12:00").put("dose:s2:12:00");
        assertEquals(2, FoodReminderPlan.snoozedAfter(snoozed, new JSONArray(), both).length());
        // taken
        JSONObject left = FoodReminderPlan.snoozedAfter(snoozed, new JSONArray().put("a"), both);
        assertFalse(left.has("a"));
        assertTrue(left.has("b"));
        // moved to 13:00 (paused and taken off the stack look the same)
        left = FoodReminderPlan.snoozedAfter(snoozed, new JSONArray(), new JSONArray().put("dose:s1:13:00").put("dose:s2:12:00"));
        assertFalse(left.has("a"));
        assertTrue(left.has("b"));
        // supplement reminders off
        assertEquals(0, FoodReminderPlan.snoozedAfter(snoozed, new JSONArray(), new JSONArray()).length());
        // only what was taken is said (FoodReminders.settle), or an app that hands over no list
        assertEquals(1, FoodReminderPlan.snoozedAfter(snoozed, new JSONArray().put("a"), null).length());
        assertTrue(FoodReminderPlan.scheduled(dose("a", "s1"), both));
        assertFalse(FoodReminderPlan.scheduled(dose("a", "s1"), new JSONArray()));
    }

    private static List<Integer> minutes(List<JSONObject> buttons) {
        return buttons.stream().map(o -> o.optInt("minutes")).collect(java.util.stream.Collectors.toList());
    }

    @Test
    public void theSnoozeButtonsLeaveRoomForTheAction() throws Exception {
        JSONObject three = lateDose();
        assertEquals(List.of(15), minutes(FoodReminderPlan.snoozeButtons(three, false)));
        assertTrue(FoodReminderPlan.hasMore(three, false));
        assertEquals(List.of(30, 60), minutes(FoodReminderPlan.snoozeButtons(three, true)));
        assertFalse(FoodReminderPlan.hasMore(three, true));
        JSONObject two = new JSONObject().put("snooze", new JSONArray("[{\"minutes\":30},{\"minutes\":60}]"));
        assertEquals(List.of(30), minutes(FoodReminderPlan.snoozeButtons(two, false)));
        assertTrue(FoodReminderPlan.hasMore(two, false));
        assertEquals(List.of(60), minutes(FoodReminderPlan.snoozeButtons(two, true)));
        JSONObject one = new JSONObject().put("snooze", new JSONArray("[{\"minutes\":30}]"));
        assertEquals(List.of(30), minutes(FoodReminderPlan.snoozeButtons(one, false)));
        assertFalse(FoodReminderPlan.hasMore(one, false));
        // off, and a reminder kept by the app from before there was a snooze
        assertTrue(FoodReminderPlan.snoozeButtons(new JSONObject().put("snooze", new JSONArray()), false).isEmpty());
        assertTrue(FoodReminderPlan.snoozeButtons(new JSONObject(), false).isEmpty());
    }

    @Test
    public void aTitleTooLongForItsLineIsInTheTextAsWell() {
        String name = "Magnesium bisglycinate 200 mg";
        assertEquals("1 scoop", FoodReminderPlan.bigText(name, "1 scoop", 1f));
        assertEquals(name + "\n1 scoop", FoodReminderPlan.bigText(name, "1 scoop", 1.5f));
        assertEquals(name + " with zinc\n1 scoop", FoodReminderPlan.bigText(name + " with zinc", "1 scoop", 1f));
    }

    @Test
    public void aMealWithSomethingInItDoesNotRing() throws Exception {
        JSONObject check = new JSONObject().put("kind", "meal").put("slot", "lunch");
        assertFalse(FoodReminderPlan.settled(check, answer("{\"meals\":[{\"id\":\"lunch\",\"entries\":[]}]}")));
        assertTrue(FoodReminderPlan.settled(check, answer("{\"meals\":[{\"id\":\"lunch\",\"entries\":[{\"id\":\"e\"}]}]}")));
        assertTrue(FoodReminderPlan.settled(check, answer("{\"meals\":[{\"id\":\"dinner\",\"entries\":[]}]}")));
        assertFalse(FoodReminderPlan.settled(check, answer("{}")));
    }

    /** The lunch reminder of the 18th, as the app hands it over; `planned`: with Log it. */
    private static JSONObject lunch(String time, boolean planned) throws Exception {
        return reminder("meal:lunch:2026-12-18", "2026-12-18", time)
                .put("action", planned ? new JSONObject().put("label", "Log it") : JSONObject.NULL)
                .put("snooze", new JSONArray("[{\"minutes\":15},{\"minutes\":30},{\"minutes\":60}]"))
                .put("settings", new JSONObject().put("label", "Settings").put("link", "forklift://food?open=reminders"))
                .put("check", new JSONObject().put("kind", "meal").put("slot", "lunch"));
    }

    @Test
    public void aSnoozedMealRingsAgainUnlessItWasLogged() throws Exception {
        long tap = at("2026-12-18", "13:05", HALIFAX);
        JSONObject snoozed = FoodReminderPlan.snooze(new JSONObject(), lunch("13:00", false), 30, tap);
        assertEquals(tap + 30 * 60_000L, FoodReminderPlan.nextSnoozed(snoozed, tap));
        JSONObject check = FoodReminderPlan.dueSnoozed(snoozed, tap + 30 * 60_000L).get(0).getJSONObject("check");
        assertFalse(FoodReminderPlan.settled(check, answer("{\"meals\":[{\"id\":\"lunch\",\"entries\":[]}]}")));
        assertTrue(FoodReminderPlan.settled(check, answer("{\"meals\":[{\"id\":\"lunch\",\"entries\":[{\"id\":\"e\"}]}]}")));
        // logged in the app, or its reminder switched off, ends the snooze; another time for it does not
        JSONArray on = new JSONArray().put("dose:s1:13:00").put("meal:lunch");
        assertEquals(1, FoodReminderPlan.snoozedAfter(snoozed, new JSONArray(), on).length());
        assertEquals(0, FoodReminderPlan.snoozedAfter(snoozed, new JSONArray().put("meal:lunch:2026-12-18"), on).length());
        assertEquals(0, FoodReminderPlan.snoozedAfter(snoozed, new JSONArray(), new JSONArray().put("meal:dinner")).length());
    }

    @Test
    public void aMealMovedToLaterAfterItRangRingsAtTheNewTimeToo() throws Exception {
        long rang = at("2026-12-18", "13:00", HALIFAX);
        JSONObject fired = new JSONObject().put(FoodReminderPlan.firedKey(lunch("13:00", false)), rang);
        assertEquals(-1, FoodReminderPlan.next(list(lunch("13:00", false)), fired, rang, HALIFAX));
        long later = at("2026-12-18", "14:00", HALIFAX);
        assertEquals(later, FoodReminderPlan.next(list(lunch("14:00", false)), fired, rang, HALIFAX));
        assertEquals(1, FoodReminderPlan.due(list(lunch("14:00", false)), fired, later, HALIFAX).size());
        // one that rang before an update of the app, remembered without its time, does not ring again
        JSONObject before = new JSONObject().put("meal:lunch:2026-12-18", rang);
        assertTrue(FoodReminderPlan.due(list(lunch("13:00", false)), before, rang + 60_000L, HALIFAX).isEmpty());
        // a dose's key has its time
        assertEquals("dose:s1:2026-12-18:23:30", FoodReminderPlan.firedKey(lateDose()));
    }

    @Test
    public void aHandoverKeepsOneWhoseAlarmIsLate() throws Exception {
        long now = at("2026-12-18", "13:03", HALIFAX);
        JSONObject dinner = reminder("meal:dinner:2026-12-18", "2026-12-18", "19:30");
        JSONArray last = list(lunch("13:00", false), dinner);
        JSONArray scheduled = new JSONArray().put("meal:lunch").put("meal:dinner");
        JSONObject handover = new JSONObject().put("reminders", list(dinner)).put("settled", new JSONArray()).put("scheduled", scheduled);
        JSONArray all = FoodReminderPlan.withOverdue(handover, last, new JSONObject(), now, HALIFAX);
        assertEquals(2, all.length());
        assertEquals("meal:lunch:2026-12-18", FoodReminderPlan.due(all, new JSONObject(), now, HALIFAX).get(0).optString("key"));
        // rung already, logged, switched off, or moved to later
        JSONObject fired = new JSONObject().put(FoodReminderPlan.firedKey(lunch("13:00", false)), now);
        assertEquals(1, FoodReminderPlan.withOverdue(handover, last, fired, now, HALIFAX).length());
        handover.put("settled", new JSONArray().put("meal:lunch:2026-12-18"));
        assertEquals(1, FoodReminderPlan.withOverdue(handover, last, new JSONObject(), now, HALIFAX).length());
        handover.put("settled", new JSONArray()).put("scheduled", new JSONArray().put("meal:dinner"));
        assertEquals(1, FoodReminderPlan.withOverdue(handover, last, new JSONObject(), now, HALIFAX).length());
        handover.put("reminders", list(lunch("14:00", false), dinner)).put("scheduled", scheduled);
        all = FoodReminderPlan.withOverdue(handover, last, new JSONObject(), now, HALIFAX);
        assertEquals(2, all.length());
        assertEquals("14:00", all.getJSONObject(0).optString("time"));
    }

    @Test
    public void theWayToTheReminderTimeShowsWhereAButtonIsFree() throws Exception {
        assertFalse(FoodReminderPlan.hasSettings(lunch("13:00", false), false));
        assertTrue(FoodReminderPlan.hasSettings(lunch("13:00", false), true));
        assertFalse(FoodReminderPlan.hasSettings(lunch("13:00", true), true));
        assertFalse(FoodReminderPlan.hasSettings(lateDose(), true));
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
