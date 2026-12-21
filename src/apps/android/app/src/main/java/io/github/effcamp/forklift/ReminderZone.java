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
 * One already shown is left alone. One whose time has gone by on the new clock is taken back, as the
 * app does when it opens. The supplement and meal reminders look after themselves (FoodReminders).
 */
final class ReminderZone {
    private ReminderZone() {}

    /** What a change of zone does to the queued reminders. */
    static final class Changes {
        /** the ones to queue again, whole, with their new moment */
        final List<JSONObject> moved = new ArrayList<>();
        /** the ids to take back */
        final List<Integer> gone = new ArrayList<>();
    }

    /** The changes to the notifications kept, for a phone that is now in `zone`. */
    static Changes changes(List<JSONObject> kept, long now, ZoneId zone) {
        Changes out = new Changes();
        for (JSONObject n : kept) {
            JSONObject schedule = n == null ? null : n.optJSONObject("schedule");
            long was = schedule == null ? -1 : moment(schedule.optString("at", ""));
            long at = n == null ? -1 : FoodReminderPlan.instantOf(n.optJSONObject("extra"), zone);
            if (was <= now || at < 0 || at == was || n.optBoolean("cancelled", false)) continue;
            if (at <= now) {
                out.gone.add(n.optInt("id"));
                continue;
            }
            try {
                JSONObject copy = new JSONObject(n.toString());
                copy.getJSONObject("schedule").put("at", written(at));
                out.moved.add(copy);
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

    /** Moves what is queued to the phone's zone. */
    static void apply(Context ctx) throws Exception {
        ZoneId zone = ZoneId.systemDefault();
        NotificationStorage storage = new NotificationStorage(ctx);
        List<JSONObject> kept = new ArrayList<>();
        for (String id : storage.getSavedNotificationIds()) kept.add(storage.getSavedNotificationAsJSObject(id));
        Changes c = changes(kept, System.currentTimeMillis(), zone);
        if (!c.gone.isEmpty()) NudgeCheck.cancelScheduled(ctx, c.gone);
        if (!c.moved.isEmpty()) {
            List<LocalNotification> moved = new ArrayList<>();
            for (JSONObject n : c.moved) moved.add(LocalNotification.Companion.buildNotificationFromJSObject(JSObject.fromJSONObject(n)));
            storage.appendNotifications(moved);
            // The same call the plugin makes after a reboot: it sets each alarm in place of the last.
            new LocalNotificationManager(storage, null, ctx, CapConfig.loadDefault(ctx)).schedule(null, moved);
        }
        JSONObject check = NudgeCheck.load(ctx);
        if (check == null) return;
        check.put("entries", entries(check.optJSONArray("entries"), zone));
        if (NudgeCheck.save(ctx, check)) NudgeCheck.schedule(ctx, check);
    }
}
