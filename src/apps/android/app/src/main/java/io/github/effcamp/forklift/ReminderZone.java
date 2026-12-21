package io.github.effcamp.forklift;

import android.content.Context;
import com.capacitorjs.plugins.localnotifications.LocalNotification;
import com.capacitorjs.plugins.localnotifications.LocalNotificationManager;
import com.capacitorjs.plugins.localnotifications.NotificationStorage;
import com.getcapacitor.CapConfig;
import com.getcapacitor.JSObject;
import java.time.Instant;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The workout-day, missed-day and check-in reminders when the phone changes zone (issue #92). The app
 * queues them with @capacitor/local-notifications as moments (lib/mobile.ts syncReminder), so 08:00 in
 * Halifax rang at 12:00 in Lisbon until the app was opened. Each one carries the day and the
 * wall-clock time it is meant for (`extra`: { date, time }), and is moved to them here.
 *
 * One already shown is left alone. One whose time has gone by on the new clock does not ring, as when
 * the app opens there, but its record stays, marked, so that it is back if the zone is (a phone near a
 * border flips between two). The plugin takes such a record for one that has rung: it never sets its
 * alarm again, and the app's next sync clears it. The supplement and meal reminders look after
 * themselves (FoodReminders).
 */
final class ReminderZone {
    /** On a record: its time went by with a change of zone, it never rang. */
    static final String PASSED = "zonePassed";

    private ReminderZone() {}

    /** What a change of zone does to the queued reminders. */
    static final class Changes {
        /** the ones to queue again, whole, with their new moment */
        final List<JSONObject> moved = new ArrayList<>();
        /** the ones whose alarm goes, whole, as their record is kept */
        final List<JSONObject> gone = new ArrayList<>();
    }

    /** The changes to the notifications kept, for a phone that is now in `zone`. */
    static Changes changes(List<JSONObject> kept, long now, ZoneId zone) {
        Changes out = new Changes();
        for (JSONObject n : kept) {
            JSONObject schedule = n == null ? null : n.optJSONObject("schedule");
            long was = schedule == null ? -1 : moment(schedule.optString("at", ""));
            long at = n == null ? -1 : FoodReminderPlan.instantOf(n.optJSONObject("extra"), zone);
            boolean passed = n != null && n.optBoolean(PASSED, false);
            if (at < 0 || at == was || n.optBoolean("cancelled", false)) continue;
            if (passed ? at <= now : was <= now) continue; // still gone by, or already shown
            try {
                JSONObject copy = new JSONObject(n.toString());
                copy.getJSONObject("schedule").put("at", written(at));
                copy.remove(PASSED);
                if (at <= now) out.gone.add(copy.put(PASSED, true));
                else out.moved.add(copy);
            } catch (JSONException ignored) { /* stays as it was */ }
        }
        return out;
    }

    /** The background check's days (NudgeCheck) with their moments in `zone`; one without a time stays. */
    static JSONArray entries(JSONArray entries, ZoneId zone) {
        JSONArray out = new JSONArray();
        for (int i = 0; entries != null && i < entries.length(); i++) {
            JSONObject e = entries.optJSONObject(i);
            if (e == null) continue;
            long at = FoodReminderPlan.instantOf(e, zone);
            try {
                out.put(at < 0 ? e : new JSONObject(e.toString()).put("at", at));
            } catch (JSONException ignored) { /* a day less to check */ }
        }
        return out;
    }

    private static long moment(String iso) {
        try {
            return Instant.parse(iso).toEpochMilli();
        } catch (Exception e) {
            return -1;
        }
    }

    /** As the plugin reads it: "2026-12-18T12:00:00.000Z", the milliseconds always there. */
    private static String written(long ms) {
        String s = Instant.ofEpochMilli(ms).truncatedTo(ChronoUnit.SECONDS).toString();
        return s.substring(0, s.length() - 1) + ".000Z";
    }

    /**
     * Moves what is queued to the phone's zone; nothing changes when it is there already. One at a time
     * with the background check, which takes reminders back and keeps its days (NudgeCheck.LOCK).
     */
    static void apply(Context ctx) throws Exception {
        synchronized (NudgeCheck.LOCK) {
            applyLocked(ctx);
        }
    }

    private static void applyLocked(Context ctx) throws Exception {
        ZoneId zone = ZoneId.systemDefault();
        NotificationStorage storage = new NotificationStorage(ctx);
        List<JSONObject> kept = new ArrayList<>();
        for (String id : storage.getSavedNotificationIds()) kept.add(storage.getSavedNotificationAsJSObject(id));
        Changes c = changes(kept, System.currentTimeMillis(), zone);
        for (JSONObject n : c.gone) {
            if (!kept(storage, n)) continue;
            NudgeCheck.cancelScheduled(ctx, Collections.singletonList(n.optInt("id")));
            storage.appendNotifications(Collections.singletonList(notification(n)));
        }
        if (!c.moved.isEmpty()) {
            LocalNotificationManager manager = new LocalNotificationManager(storage, null, ctx, CapConfig.loadDefault(ctx));
            for (JSONObject n : c.moved) {
                if (!kept(storage, n)) continue;
                List<LocalNotification> one = Collections.singletonList(notification(n));
                storage.appendNotifications(one);
                // The same call the plugin makes after a reboot: it sets the alarm in place of the last.
                manager.schedule(null, one);
            }
        }
        JSONObject check = NudgeCheck.load(ctx);
        if (check == null) return;
        check.put("entries", entries(check.optJSONArray("entries"), zone));
        if (NudgeCheck.save(ctx, check)) NudgeCheck.schedule(ctx, check);
    }

    /** Whether the plugin still has it: an open app may have taken it back a moment ago. */
    private static boolean kept(NotificationStorage storage, JSONObject n) {
        return storage.getSavedNotificationAsJSObject(String.valueOf(n.optInt("id"))) != null;
    }

    private static LocalNotification notification(JSONObject n) throws Exception {
        return LocalNotification.Companion.buildNotificationFromJSObject(JSObject.fromJSONObject(n));
    }
}
