package io.github.effcamp.forklift;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The pure part of the food reminders (FoodReminders): when each one rings, which are due now,
 * what the server's answer says about one, and what came of sending a tap. No Android here, so the
 * rules have JVM tests (FoodReminderPlanTest).
 *
 * A reminder, as the app hands it over (lib/food-reminders.ts):
 *   { key, date: "YYYY-MM-DD", time: "HH:MM", title, body, link,
 *     action: { label, calls: [{ proc, input }] } | null,
 *     snooze: [{ minutes, label }], settings: { label, link } | absent,
 *     check: { proc, input, kind: "dose", supplementId, time } | { proc, input, kind: "meal", slot } | null }
 *
 * The snoozed ones are kept by key, each with the reminder whole: the app hands over nothing whose
 * time has gone, and it must not need the app to ring again.
 *   { [key]: { at: ms, reminder } }
 * `at` is a moment, not a wall-clock time: half an hour from now is that in any zone. What the
 * reminder asks and sends still names the day its dose or meal is for, so one snoozed past midnight counts
 * on the day it was due.
 */
final class FoodReminderPlan {
    /** A reminder whose time went by longer ago than this (the phone was off) is dropped, not shown late. */
    static final long LATE_MS = 3 * 3_600_000L;
    /** Ringing this much early is fine: an alarm can come a few seconds before its minute. */
    static final long EARLY_MS = 30_000L;
    /** How long a reminder that went out is remembered, so it never goes out twice. */
    static final long REMEMBER_MS = 2 * 24 * 3_600_000L;

    private FoodReminderPlan() {}

    /**
     * When a wall-clock time on a day happens in a zone, in ms; -1 when either cannot be read. The
     * zone is the phone's at the time of asking, so a reminder follows the phone to another zone.
     * A time that a spring-forward skips happens as the day resumes (02:30 becomes 03:30) and one
     * that a fall-back repeats happens the first time, as core/time.ts instantAt has it.
     */
    static long instantOf(String date, String time, ZoneId zone) {
        try {
            return LocalDate.parse(date).atTime(LocalTime.parse(time)).atZone(zone).toInstant().toEpochMilli();
        } catch (Exception e) {
            return -1;
        }
    }

    /**
     * The time of day of an instant as a person reads it, "9:30 PM", with a space that never breaks the
     * line: core/format.ts fmtClock, whatever the phone's language and clock setting.
     */
    static String clockText(long at, ZoneId zone) {
        LocalTime t = Instant.ofEpochMilli(at).atZone(zone).toLocalTime();
        int hour = t.getHour() % 12 == 0 ? 12 : t.getHour() % 12;
        return hour + (t.getMinute() < 10 ? ":0" : ":") + t.getMinute() + "\u00a0" + (t.getHour() < 12 ? "AM" : "PM");
    }

    /**
     * What a reminder that went out is remembered by. A dose's key has its time in it; a meal's has
     * not, so the time is added: moved to later on the day it rang already, it rings again then.
     */
    static String firedKey(JSONObject r) {
        String key = r.optString("key");
        JSONObject check = r.optJSONObject("check");
        return isMeal(check) ? key + ":" + r.optString("time") : key;
    }

    /** Whether it went out. The bare key of a meal is how the app remembered one before it added the time. */
    private static boolean gone(JSONObject fired, JSONObject r) {
        return fired.has(firedKey(r)) || fired.has(r.optString("key"));
    }

    private static boolean isMeal(JSONObject check) {
        return check != null && "meal".equals(check.optString("kind"));
    }

    static long instantOf(JSONObject r, ZoneId zone) {
        return r == null ? -1 : instantOf(r.optString("date", ""), r.optString("time", ""), zone);
    }

    /** What is due now and has not gone out: its time has come, and it is no more than LATE_MS old. */
    static List<JSONObject> due(JSONArray reminders, JSONObject fired, long now, ZoneId zone) {
        List<JSONObject> out = new ArrayList<>();
        for (JSONObject r : list(reminders)) {
            long at = instantOf(r, zone);
            if (at < 0 || gone(fired, r)) continue;
            if (at <= now + EARLY_MS && at > now - LATE_MS) out.add(r);
        }
        Collections.sort(out, (a, b) -> Long.compare(instantOf(a, zone), instantOf(b, zone)));
        return out;
    }

    /**
     * The reminders of a new handover, with those of the last one whose time has come and whose alarm
     * has not: an alarm that may not be exact comes late, and the app hands over nothing whose time
     * has gone. Not one done or no longer scheduled, nor one the handover has at another time.
     */
    static JSONArray withOverdue(JSONObject handover, JSONArray last, JSONObject fired, long now, ZoneId zone) {
        JSONArray reminders = handover.optJSONArray("reminders");
        JSONArray out = new JSONArray();
        List<String> keys = new ArrayList<>();
        for (JSONObject r : list(reminders)) {
            out.put(r);
            keys.add(r.optString("key"));
        }
        for (JSONObject r : due(last, fired, now, zone)) {
            String key = r.optString("key");
            if (keys.contains(key) || has(handover.optJSONArray("settled"), key)) continue;
            if (scheduled(r, handover.optJSONArray("scheduled"))) out.put(r);
        }
        return out;
    }

    /** When the alarm should next go off: the soonest reminder still to go out, or -1 for none. */
    static long next(JSONArray reminders, JSONObject fired, long now, ZoneId zone) {
        long best = -1;
        for (JSONObject r : list(reminders)) {
            long at = instantOf(r, zone);
            if (at < 0 || at <= now - LATE_MS || gone(fired, r)) continue;
            if (best < 0 || at < best) best = at;
        }
        return best < 0 ? -1 : Math.max(best, now);
    }

    /** The snoozed reminders with this one put off to `minutes` from now, in place of any earlier snooze of it. */
    static JSONObject snooze(JSONObject snoozed, JSONObject reminder, int minutes, long now) throws JSONException {
        return new JSONObject(snoozed.toString())
                .put(reminder.getString("key"), new JSONObject().put("at", now + minutes * 60_000L).put("reminder", reminder));
    }

    /** The snoozed reminders whose time has come, soonest first; no more than LATE_MS old, as with due(). */
    static List<JSONObject> dueSnoozed(JSONObject snoozed, long now) {
        List<JSONObject> entries = new ArrayList<>();
        for (Iterator<String> it = snoozed.keys(); it.hasNext(); ) {
            JSONObject s = snoozed.optJSONObject(it.next());
            if (s == null || s.optJSONObject("reminder") == null) continue;
            long at = s.optLong("at", 0);
            if (at <= now + EARLY_MS && at > now - LATE_MS) entries.add(s);
        }
        Collections.sort(entries, (a, b) -> Long.compare(a.optLong("at"), b.optLong("at")));
        List<JSONObject> out = new ArrayList<>();
        for (JSONObject s : entries) out.add(s.optJSONObject("reminder"));
        return out;
    }

    /**
     * The snoozed reminders still to come: without those due now. One gone by without ringing stays for
     * REMEMBER_MS: a clock that ran ahead and was set back has it still to come.
     */
    static JSONObject stillSnoozed(JSONObject snoozed, long now) {
        JSONObject out = new JSONObject();
        for (Iterator<String> it = snoozed.keys(); it.hasNext(); ) {
            String k = it.next();
            JSONObject s = snoozed.optJSONObject(k);
            try {
                if (s == null) continue;
                long at = s.optLong("at", 0);
                if (at > now + EARLY_MS || (at <= now - LATE_MS && at > now - REMEMBER_MS)) out.put(k, s);
            } catch (Exception ignored) { /* a key org.json refuses: dropped */ }
        }
        return out;
    }

    /** When the soonest snoozed reminder rings, or -1 for none. */
    static long nextSnoozed(JSONObject snoozed, long now) {
        long best = -1;
        for (Iterator<String> it = snoozed.keys(); it.hasNext(); ) {
            JSONObject s = snoozed.optJSONObject(it.next());
            long at = s == null ? 0 : s.optLong("at", 0);
            if (at <= now - LATE_MS) continue;
            if (best < 0 || at < best) best = at;
        }
        return best < 0 ? -1 : Math.max(best, now);
    }

    /** The snoozed reminders after a handover: without those done in the app and those no longer scheduled. */
    static JSONObject snoozedAfter(JSONObject snoozed, JSONArray settled, JSONArray scheduled) {
        JSONObject out = new JSONObject();
        for (Iterator<String> it = snoozed.keys(); it.hasNext(); ) {
            String k = it.next();
            JSONObject s = snoozed.optJSONObject(k);
            if (s == null || has(settled, k) || !scheduled(s.optJSONObject("reminder"), scheduled)) continue;
            try {
                out.put(k, s);
            } catch (Exception ignored) { /* a key org.json refuses: dropped */ }
        }
        return out;
    }

    /**
     * Whether a reminder is still one of those the app says are scheduled: a dose at its time
     * ("dose:supplementId:HH:MM"), a meal at any time ("meal:slot"); neither while its reminders are
     * off. A handover from an app without the list (null) says nothing against it.
     */
    static boolean scheduled(JSONObject reminder, JSONArray scheduled) {
        JSONObject check = reminder == null ? null : reminder.optJSONObject("check");
        if (check == null) return false;
        String ref = isMeal(check) ? "meal:" + check.optString("slot")
                : "dose:" + check.optString("supplementId") + ":" + check.optString("time");
        return scheduled == null || has(scheduled, ref);
    }

    private static boolean has(JSONArray a, String value) {
        for (int i = 0; a != null && i < a.length(); i++) if (value.equals(a.optString(i, null))) return true;
        return false;
    }

    /**
     * The snooze lengths that get a button. Android shows three, and the action (Take, Log it) is
     * always one of them when there is one: the shortest length stands beside it as Snooze, with More
     * (hasMore) in the last place when there are others, which shows the notification again with those
     * (`rest`).
     */
    static List<JSONObject> snoozeButtons(JSONObject r, boolean rest) {
        List<JSONObject> all = new ArrayList<>();
        JSONArray options = r.optJSONArray("snooze");
        for (int i = 0; options != null && i < options.length(); i++) {
            JSONObject o = options.optJSONObject(i);
            if (o != null && o.optInt("minutes", 0) > 0) all.add(o);
        }
        int n = all.size();
        return rest ? all.subList(Math.min(1, n), Math.min(3, n)) : all.subList(0, Math.min(1, n));
    }

    /** How long a title fits in one line of an opened notification, on a 360 dp wide phone with normal text. */
    static final int TITLE_FITS = 36;

    /**
     * The text of the opened notification, which wraps where a title is cut: it starts with the
     * title when that one is too long for its line in the phone's text size.
     */
    static String bigText(String title, String body, float fontScale) {
        return title.length() * fontScale > TITLE_FITS ? title + "\n" + body : body;
    }

    static boolean hasMore(JSONObject r, boolean rest) {
        JSONArray options = r.optJSONArray("snooze");
        return !rest && options != null && options.length() > 1;
    }

    /** Whether the button to the reminder's time shows: behind More, where one of the three is free. */
    static boolean hasSettings(JSONObject r, boolean rest) {
        return rest && r.optJSONObject("settings") != null
                && snoozeButtons(r, true).size() + (r.optJSONObject("action") == null ? 0 : 1) < 3;
    }

    /**
     * The keys that went out, without those older than REMEMBER_MS. Of a reminder still kept it stays
     * however old: a clock that ran days ahead and was set back would ring it again.
     */
    static JSONObject pruned(JSONObject fired, JSONArray reminders, long now) {
        JSONObject out = new JSONObject();
        Set<String> kept = new HashSet<>();
        for (JSONObject r : list(reminders)) {
            kept.add(firedKey(r));
            kept.add(r.optString("key"));
        }
        for (Iterator<String> it = fired.keys(); it.hasNext(); ) {
            String k = it.next();
            long at = fired.optLong(k, 0);
            try {
                if (at > now - REMEMBER_MS || kept.contains(k)) out.put(k, at);
            } catch (Exception ignored) { /* a key org.json refuses: dropped */ }
        }
        return out;
    }

    /**
     * Whether the server's answer to a reminder's check says it is done already, so it need not
     * ring: a dose taken (or no longer due that day: paused, taken off the stack, another time), a
     * meal with something in it (or no longer in the diary). An answer that cannot be read says
     * nothing, and the reminder rings.
     */
    static boolean settled(JSONObject check, JSONObject answer) {
        if (check == null || answer == null) return false;
        JSONObject result = answer.optJSONObject("result");
        JSONObject data = result == null ? null : result.optJSONObject("data");
        if (data == null) return false;
        String kind = check.optString("kind", "");
        if ("dose".equals(kind)) {
            JSONArray items = data.optJSONArray("items");
            if (items == null) return false;
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item == null || !check.optString("supplementId").equals(item.optString("supplementId", null))) continue;
                JSONObject today = item.optJSONObject("today");
                JSONArray doses = today == null ? null : today.optJSONArray("doses");
                if (doses == null) return false;
                for (int j = 0; j < doses.length(); j++) {
                    JSONObject d = doses.optJSONObject(j);
                    if (d != null && check.optString("time").equals(d.optString("time", null))) return d.optBoolean("taken", false);
                }
                return true;
            }
            return true;
        }
        if ("meal".equals(kind)) {
            JSONArray meals = data.optJSONArray("meals");
            if (meals == null) return false;
            for (int i = 0; i < meals.length(); i++) {
                JSONObject m = meals.optJSONObject(i);
                if (m == null || !check.optString("slot").equals(m.optString("id", null))) continue;
                JSONArray entries = m.optJSONArray("entries");
                return entries != null && entries.length() > 0;
            }
            return true;
        }
        return false;
    }

    enum Outcome { SENT, RETRY, FAILED }

    /**
     * What an answer to a tap's call means. 2xx: done. 409: done already (the dose was taken, or
     * this same tap was sent before and its answer lost: the retry key makes it count once). No
     * answer (status -1), a 5xx (the server down, or a server and app of different versions:
     * 503), a timeout or too many requests: send it again later. Anything else will not get better
     * by trying again (signed out, the meal deleted).
     */
    static Outcome outcome(int status) {
        if (status >= 200 && status < 300) return Outcome.SENT;
        if (status == 409) return Outcome.SENT;
        if (status < 0 || status >= 500 || status == 408 || status == 429) return Outcome.RETRY;
        return Outcome.FAILED;
    }

    /** A stable notification id for a reminder, away from the small ids the app's other notifications use. */
    static int notificationId(String key) {
        return 0x4000_0000 | (key.hashCode() & 0x3FFF_FFFF);
    }

    private static List<JSONObject> list(JSONArray a) {
        List<JSONObject> out = new ArrayList<>();
        if (a == null) return out;
        for (int i = 0; i < a.length(); i++) {
            JSONObject r = a.optJSONObject(i);
            if (r != null && !r.optString("key", "").isEmpty()) out.add(r);
        }
        return out;
    }
}
