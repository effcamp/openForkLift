package io.github.effcamp.forklift;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Supplement and meal reminders (frontend lib/food-reminders.ts, which works out what is due with
 * core/food-reminders.ts and hands it over through FoodRemindersPlugin). They ring with the app
 * closed, and their action (Take, Log it) is sent from here without opening it.
 *
 * - What is kept: the paired server, the headers a request carries (the device token among them,
 *   so the whole of it is sealed with the Keystore key NudgeCheck uses), the app's contract and the
 *   reminders of the next days. Which reminders went out, and the taps still to send, are kept
 *   beside it.
 * - One alarm at a time, for the soonest reminder still to go out (FoodReminderReceiver). Exact when
 *   Android allows it, else as near as it lets an app. A reboot, an update of the app, a new time
 *   or zone on the phone, and the exact-alarm permission changing all arm it again: the times are
 *   wall-clock times on a day, worked out in the phone's zone at that moment.
 * - Before it rings, a reminder asks the server whether it is done already (a dose taken or a meal
 *   logged on another device). No answer: it rings.
 * - A reminder goes out once, ever: what went out is remembered for two days, and for as long as it is
 *   among those kept, whatever the app hands over again in that time (a meal moved to later that day is
 *   a new one). One whose time went by unseen is not remembered: a clock that ran ahead and was set
 *   back brings it again. One that comes out
 *   settled in the app (the dose taken there, the meal logged) is taken off the shade.
 * - One can be snoozed: a dose for the lengths its supplement offers, a meal for 15, 30 or 60
 *   minutes. The phone keeps the reminder with the moment it rings again, beside what went out; the
 *   same alarm rings it, after the same question to the server. A dose taken or a meal logged in the
 *   app, a dose no longer scheduled, or its reminders switched off, ends it.
 * - A tap on the action goes to the server as the app's own call would (the same procedure, the
 *   same retry key, so it counts once however often it is sent). Without a connection it waits and
 *   FoodReminderJob sends it once there is one.
 */
final class FoodReminders {
    static final String CHANNEL_ID = "food-reminders";
    static final int JOB_ID = 46_302;
    private static final int ALARM_CODE = 46_301;
    private static final int WINDOW_CODE = 46_303;
    /** The shortest window Android gives an alarm that may not be exact. */
    private static final long WINDOW_MS = 10 * 60_000L;
    private static final String PREFS = "forklift_food_reminders";
    private static final int TIMEOUT_MS = 4_000;
    /** How long a receiver spends on the network before it shows the reminder or keeps the tap. */
    private static final long BUDGET_MS = 8_000;
    private static final Object LOCK = new Object();

    private FoodReminders() {}

    // ---------------------------------------------------------------- what is kept

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static JSONObject config(Context ctx) {
        SharedPreferences p = prefs(ctx);
        String plain = NudgeCheck.open(p.getString("iv", null), p.getString("config", null));
        try {
            return plain == null ? null : new JSONObject(plain);
        } catch (Exception e) {
            return null;
        }
    }

    private static JSONObject json(SharedPreferences p, String key) {
        try {
            return new JSONObject(p.getString(key, "{}"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private static JSONArray queue(SharedPreferences p) {
        try {
            return new JSONArray(p.getString("queue", "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    /** The app's reminders, in place of the last ones. False when they could not be kept. */
    static boolean set(Context ctx, JSONObject config) {
        synchronized (LOCK) {
            JSONObject last = config(ctx);
            if (last != null) {
                JSONArray all = FoodReminderPlan.withOverdue(config, last.optJSONArray("reminders"), json(prefs(ctx), "fired"),
                        System.currentTimeMillis(), ZoneId.systemDefault());
                try {
                    config.put("reminders", all);
                } catch (JSONException ignored) { /* the new ones alone */ }
            }
            String[] sealed = NudgeCheck.seal(config.toString());
            if (sealed == null) return false;
            prefs(ctx).edit().putString("iv", sealed[0]).putString("config", sealed[1]).apply();
            settle(ctx, config.optJSONArray("settled"), config.optJSONArray("scheduled"));
        }
        if (queue(prefs(ctx)).length() > 0) scheduleFlush(ctx);
        return true;
    }

    /** Done in the app since they rang (a dose taken, a meal logged there): off the shade, and not snoozed any more. */
    static void settle(Context ctx, JSONArray settled, JSONArray scheduled) {
        synchronized (LOCK) {
            SharedPreferences p = prefs(ctx);
            p.edit().putString("snoozed", FoodReminderPlan.snoozedAfter(json(p, "snoozed"), settled, scheduled).toString()).apply();
        }
        for (int i = 0; settled != null && i < settled.length(); i++) {
            String key = settled.optString(i, "");
            if (!key.isEmpty()) cancel(ctx, FoodReminderPlan.notificationId(key));
        }
        arm(ctx);
    }

    /** No more reminders (switched off, signed out). Taps still waiting are still sent. */
    static void clear(Context ctx) {
        synchronized (LOCK) {
            prefs(ctx).edit().remove("iv").remove("config").remove("snoozed").apply();
        }
        arm(ctx);
    }

    // ---------------------------------------------------------------- the alarm

    private static PendingIntent alarmIntent(Context ctx, int code) {
        Intent i = new Intent(ctx, FoodReminderReceiver.class).setAction(FoodReminderReceiver.ALARM);
        return PendingIntent.getBroadcast(ctx, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /**
     * Sets the alarm for the soonest reminder still to go out, or takes it away when there is none.
     * Without the permission for exact alarms (off on a new install) there are two: the one that also
     * rings while the phone sleeps may come up to an hour late, so another, which does not, keeps it
     * within ten minutes while the phone is awake. Whichever comes second finds the reminder gone out.
     */
    static void arm(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        // Under the lock to the end: two at once would otherwise leave the alarm of the one that knew less.
        synchronized (LOCK) {
            JSONObject config = config(ctx);
            JSONArray reminders = config == null ? null : config.optJSONArray("reminders");
            long now = System.currentTimeMillis();
            ZoneId zone = ZoneId.systemDefault();
            SharedPreferences p = prefs(ctx);
            JSONObject fired = FoodReminderPlan.pruned(json(p, "fired"), reminders, now);
            p.edit().putString("fired", fired.toString()).apply();
            long at = FoodReminderPlan.next(reminders, fired, now, zone);
            // Without the server's address nothing rings, a snoozed one either.
            long again = config == null ? -1 : FoodReminderPlan.nextSnoozed(json(p, "snoozed"), now);
            if (again >= 0 && (at < 0 || again < at)) at = again;
            PendingIntent pi = alarmIntent(ctx, ALARM_CODE);
            PendingIntent window = alarmIntent(ctx, WINDOW_CODE);
            am.cancel(window);
            if (at < 0) {
                am.cancel(pi);
            } else if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
                am.setWindow(AlarmManager.RTC_WAKEUP, at, WINDOW_MS, window);
            }
        }
    }

    /** The alarm went off: shows what is due (unless the server says it is done), then arms the next. */
    static void ring(Context ctx) {
        JSONObject config;
        List<JSONObject> due;
        synchronized (LOCK) {
            config = config(ctx);
            JSONArray reminders = config == null ? null : config.optJSONArray("reminders");
            long now = System.currentTimeMillis();
            SharedPreferences p = prefs(ctx);
            JSONObject fired = FoodReminderPlan.pruned(json(p, "fired"), reminders, now);
            due = FoodReminderPlan.due(reminders, fired, now, ZoneId.systemDefault());
            // Marked before it is shown: an alarm that comes again meanwhile finds it gone out.
            for (JSONObject r : due) put(fired, FoodReminderPlan.firedKey(r), now);
            SharedPreferences.Editor e = p.edit().putString("fired", fired.toString());
            if (config != null) {
                JSONObject snoozed = json(p, "snoozed");
                // Moved to a later time after its snooze: it rings now, once.
                for (JSONObject r : due) snoozed.remove(r.optString("key"));
                due.addAll(FoodReminderPlan.dueSnoozed(snoozed, now));
                e.putString("snoozed", FoodReminderPlan.stillSnoozed(snoozed, now).toString());
            }
            e.apply();
        }
        if (config != null && !due.isEmpty()) {
            long deadline = System.currentTimeMillis() + BUDGET_MS;
            Map<String, JSONObject> answers = new HashMap<>();
            for (JSONObject r : due) {
                JSONObject check = r.optJSONObject("check");
                if (check != null && System.currentTimeMillis() < deadline) {
                    String url = url(config, check.optString("proc"), check.optJSONObject("input"));
                    if (url != null && !answers.containsKey(url)) answers.put(url, get(url, config.optJSONObject("headers")));
                    if (url != null && FoodReminderPlan.settled(check, answers.get(url))) continue;
                }
                show(ctx, config, r, false);
            }
        }
        arm(ctx);
    }

    private static void put(JSONObject o, String key, long v) {
        try {
            o.put(key, v);
        } catch (Exception ignored) { /* a key org.json refuses */ }
    }

    // ---------------------------------------------------------------- the notification

    private static NotificationManager channel(Context ctx) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            // Every time: for a channel that is there it only brings its name and description up to date.
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, ctx.getString(R.string.food_channel_name), NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription(ctx.getString(R.string.food_channel_desc));
            nm.createNotificationChannel(ch);
        }
        return nm;
    }

    private static PendingIntent open(Context ctx, String link, int code) {
        Intent i = new Intent(ctx, MainActivity.class)
                .setAction(Intent.ACTION_VIEW)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (link != null && link.startsWith("forklift://")) i.setData(Uri.parse(link));
        return PendingIntent.getActivity(ctx, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static Notification.Builder builder(Context ctx, String title, String body, String link, int id) {
        Notification.Builder b = new Notification.Builder(ctx, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_food)
                .setContentTitle(title)
                .setCategory(Notification.CATEGORY_REMINDER)
                .setContentIntent(open(ctx, link, id))
                .setAutoCancel(true);
        if (body != null && !body.isEmpty()) {
            float scale = ctx.getResources().getConfiguration().fontScale;
            b.setContentText(body).setStyle(new Notification.BigTextStyle().bigText(FoodReminderPlan.bigText(title, body, scale)));
        }
        return b;
    }

    private static PendingIntent tap(Context ctx, Intent i, int id) {
        return PendingIntent.getBroadcast(ctx, id, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Shows a reminder. `rest`: again, without a sound, asking which of the snooze lengths behind More. */
    static void show(Context ctx, JSONObject config, JSONObject r, boolean rest) {
        NotificationManager nm = channel(ctx);
        if (nm == null) return;
        String key = r.optString("key");
        int id = FoodReminderPlan.notificationId(key);
        String title = r.optString("title", "");
        String link = r.optString("link", "");
        String body = r.optString("body", "");
        if (rest) body = text(config, "longer", "Snooze for how long?") + "\n" + body;
        Notification.Builder b = builder(ctx, title, body, link, id)
                .setWhen(System.currentTimeMillis()).setShowWhen(true).setOnlyAlertOnce(rest);
        JSONObject action = r.optJSONObject("action");
        JSONArray calls = action == null ? null : action.optJSONArray("calls");
        if (calls != null && calls.length() > 0) {
            Intent i = new Intent(ctx, FoodReminderReceiver.class)
                    .setAction(FoodReminderReceiver.ACT)
                    .putExtra("id", id)
                    .putExtra("key", key)
                    .putExtra("title", title)
                    .putExtra("link", link)
                    .putExtra("calls", calls.toString());
            b.addAction(new Notification.Action.Builder(null, action.optString("label", "OK"), tap(ctx, i, id)).build());
        }
        for (JSONObject o : FoodReminderPlan.snoozeButtons(r, rest)) {
            int minutes = o.optInt("minutes");
            Intent i = new Intent(ctx, FoodReminderReceiver.class)
                    .setAction(FoodReminderReceiver.SNOOZE)
                    // An intent's extras don't tell two PendingIntents apart, its data does.
                    .setData(Uri.parse("snooze:" + minutes))
                    .putExtra("minutes", minutes)
                    .putExtra("reminder", r.toString());
            // Kept to a word: with three buttons a phone gives each about ten letters, fewer in large text.
            String label = rest ? o.optString("label", minutes + " min") : text(config, "snooze", "Snooze");
            b.addAction(new Notification.Action.Builder(null, label, tap(ctx, i, id)).build());
        }
        if (FoodReminderPlan.hasMore(r, rest)) {
            Intent i = new Intent(ctx, FoodReminderReceiver.class)
                    .setAction(FoodReminderReceiver.MORE)
                    .putExtra("reminder", r.toString());
            b.addAction(new Notification.Action.Builder(null, text(config, "more", "More"), tap(ctx, i, id)).build());
        }
        if (FoodReminderPlan.hasSettings(r, rest)) {
            JSONObject settings = r.optJSONObject("settings");
            PendingIntent there = open(ctx, settings.optString("link", ""), id);
            b.addAction(new Notification.Action.Builder(null, settings.optString("label", "Settings"), there).build());
        }
        try {
            nm.notify(id, b.build());
        } catch (SecurityException ignored) { /* notifications not allowed */ }
    }

    private static String text(JSONObject config, String key, String fallback) {
        JSONObject texts = config == null ? null : config.optJSONObject("texts");
        String s = texts == null ? "" : texts.optString(key, "");
        return s.isEmpty() ? fallback : s;
    }

    /**
     * A short note in place of the reminder: what happened to the tap. It replaces the reminder
     * while that is still up, so it makes no sound of its own.
     */
    private static void note(Context ctx, int id, String title, String body, String link, long timeoutMs) {
        NotificationManager nm = channel(ctx);
        if (nm == null) return;
        Notification.Builder b = builder(ctx, title, body, link, id).setOnlyAlertOnce(true);
        if (timeoutMs > 0) b.setTimeoutAfter(timeoutMs);
        try {
            nm.notify(id, b.build());
        } catch (SecurityException ignored) { /* notifications not allowed */ }
    }

    // ---------------------------------------------------------------- the snooze

    /** A tap on More: the same notification with the other snooze lengths. */
    static void more(Context ctx, String reminder) throws JSONException {
        show(ctx, config(ctx), new JSONObject(reminder), true);
    }

    /** A tap on a snooze button: this dose or meal rings again that long from now, whatever the app does meanwhile. */
    static void snooze(Context ctx, String reminder, int minutes) throws JSONException {
        JSONObject r = new JSONObject(reminder);
        int id = FoodReminderPlan.notificationId(r.getString("key"));
        long now = System.currentTimeMillis();
        JSONObject config;
        synchronized (LOCK) {
            config = config(ctx);
            // Signed out, switched off or taken off the schedule since it rang: it does not ring again.
            if (config == null || !FoodReminderPlan.scheduled(r, config.optJSONArray("scheduled"))) {
                cancel(ctx, id);
                return;
            }
            SharedPreferences p = prefs(ctx);
            p.edit().putString("snoozed", FoodReminderPlan.snooze(json(p, "snoozed"), r, minutes, now).toString()).apply();
        }
        arm(ctx);
        String until = FoodReminderPlan.clockText(now + minutes * 60_000L, ZoneId.systemDefault());
        note(ctx, id, r.optString("title", ""), text(config, "snoozed", "Snoozed until {0}").replace("{0}", until), r.optString("link", ""), 5_000L);
    }

    // ---------------------------------------------------------------- the action

    private static void cancel(Context ctx, int id) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(id);
    }

    /** A tap on Take or Log it: sent now, or kept to send once there is a connection. */
    static void act(Context ctx, int id, String key, String title, String link, String callsJson) {
        JSONObject config = config(ctx);
        // Snooze and then this, tapped before the buttons went: this one counts.
        synchronized (LOCK) {
            SharedPreferences p = prefs(ctx);
            JSONObject snoozed = json(p, "snoozed");
            if (key != null && snoozed.remove(key) != null) p.edit().putString("snoozed", snoozed.toString()).apply();
        }
        // The button goes at once, so it is not tapped twice while this is sent.
        note(ctx, id, title, text(config, "saving", "Saving\u2026"), link, 0);
        JSONArray calls;
        try {
            calls = new JSONArray(callsJson);
        } catch (Exception e) {
            cancel(ctx, id);
            return;
        }
        // When it was taken is when it was tapped, however late it reaches the server.
        String now = Instant.now().truncatedTo(ChronoUnit.MILLIS).toString();
        for (int i = 0; i < calls.length(); i++) {
            JSONObject c = calls.optJSONObject(i);
            JSONObject input = c == null ? null : c.optJSONObject("input");
            if (input != null && "food.intakes.take".equals(c.optString("proc")) && !input.has("takenAt")) {
                try {
                    input.put("takenAt", now);
                } catch (Exception ignored) { /* sent without: the server takes the moment it arrives */ }
            }
        }
        JSONObject item = new JSONObject();
        try {
            item.put("id", id).put("title", title).put("link", link).put("calls", calls);
        } catch (Exception e) {
            cancel(ctx, id);
            return;
        }
        FoodReminderPlan.Outcome o = send(config, item, System.currentTimeMillis() + BUDGET_MS);
        if (o == FoodReminderPlan.Outcome.SENT) {
            cancel(ctx, id);
            return;
        }
        if (o == FoodReminderPlan.Outcome.FAILED) {
            note(ctx, id, title, text(config, "failed", "Could not save this. Open ForkLift to do it there."), link, 0);
            return;
        }
        synchronized (LOCK) {
            SharedPreferences p = prefs(ctx);
            JSONArray q = queue(p);
            q.put(item);
            p.edit().putString("queue", q.toString()).apply();
        }
        note(ctx, id, title, text(config, "queued", "Saved on the phone. It goes to your server once you are online."), link, 15_000L);
        scheduleFlush(ctx);
    }

    /**
     * Sends an item's calls that are still to go, in order. Each one sent leaves the item, so a
     * later try starts where this one stopped.
     */
    private static FoodReminderPlan.Outcome send(JSONObject config, JSONObject item, long deadline) {
        JSONArray calls = item.optJSONArray("calls");
        if (calls == null) return FoodReminderPlan.Outcome.SENT;
        if (config == null) return FoodReminderPlan.Outcome.RETRY;
        while (calls.length() > 0) {
            if (System.currentTimeMillis() > deadline) return FoodReminderPlan.Outcome.RETRY;
            JSONObject c = calls.optJSONObject(0);
            String url = c == null ? null : url(config, c.optString("proc"), null);
            if (url == null) {
                calls.remove(0);
                continue;
            }
            JSONObject input = c.optJSONObject("input");
            int status = post(url, config.optJSONObject("headers"), input == null ? "{}" : input.toString());
            FoodReminderPlan.Outcome o = FoodReminderPlan.outcome(status);
            if (o != FoodReminderPlan.Outcome.SENT) return o;
            calls.remove(0);
        }
        return FoodReminderPlan.Outcome.SENT;
    }

    /** Sends the taps waiting. True when some are still waiting (no connection yet). */
    static boolean flush(Context ctx) {
        JSONArray q;
        synchronized (LOCK) {
            q = queue(prefs(ctx));
        }
        if (q.length() == 0) return false;
        JSONObject config = config(ctx);
        JSONArray left = new JSONArray();
        for (int i = 0; i < q.length(); i++) {
            JSONObject item = q.optJSONObject(i);
            if (item == null) continue;
            FoodReminderPlan.Outcome o = send(config, item, Long.MAX_VALUE);
            if (o == FoodReminderPlan.Outcome.RETRY) left.put(item);
            else if (o == FoodReminderPlan.Outcome.FAILED)
                note(ctx, item.optInt("id"), item.optString("title"), text(config, "failed", "Could not save this. Open ForkLift to do it there."), item.optString("link"), 0);
        }
        synchronized (LOCK) {
            // Taps made while these were sent go on waiting after them.
            JSONArray now = queue(prefs(ctx));
            for (int i = q.length(); i < now.length(); i++) left.put(now.opt(i));
            prefs(ctx).edit().putString("queue", left.toString()).apply();
        }
        return left.length() > 0;
    }

    /** Runs FoodReminderJob once there is a connection, and again later while taps are waiting. */
    static void scheduleFlush(Context ctx) {
        JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js == null) return;
        js.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(ctx, FoodReminderJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setBackoffCriteria(60_000L, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                .setPersisted(true)
                .build());
    }

    // ---------------------------------------------------------------- the server

    /** The address of a procedure (tRPC, as lib/trpc.ts calls it), with its input for a query. */
    static String url(JSONObject config, String proc, JSONObject input) {
        String server = config == null ? "" : config.optString("server", "");
        if (server.isEmpty() || proc == null || !proc.matches("[A-Za-z]+(\\.[A-Za-z]+)+")) return null;
        StringBuilder u = new StringBuilder(server).append("/api/trpc/").append(proc).append("?contract=").append(config.optInt("contract", 0));
        try {
            if (input != null) u.append("&input=").append(URLEncoder.encode(input.toString(), "UTF-8"));
        } catch (Exception e) {
            return null;
        }
        return u.toString();
    }

    private static void headers(HttpURLConnection c, JSONObject headers) {
        if (headers == null) return;
        for (Iterator<String> it = headers.keys(); it.hasNext(); ) {
            String k = it.next();
            c.setRequestProperty(k, headers.optString(k));
        }
    }

    /** The status of a POST with a JSON body, or -1 when nothing answered. */
    static int post(String url, JSONObject headers, String body) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(TIMEOUT_MS);
            c.setReadTimeout(TIMEOUT_MS);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            headers(c, headers);
            c.setRequestProperty("Content-Type", "application/json");
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = c.getOutputStream()) {
                out.write(bytes);
            }
            return c.getResponseCode();
        } catch (Exception e) {
            return -1;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** A query's answer, or null for anything that is not a 200 with JSON. */
    static JSONObject get(String url, JSONObject headers) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(TIMEOUT_MS);
            c.setReadTimeout(TIMEOUT_MS);
            headers(c, headers);
            if (c.getResponseCode() != 200) return null;
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                for (int n; (n = in.read(buf)) > 0 && out.size() < 1_000_000; ) out.write(buf, 0, n);
                return new JSONObject(out.toString(StandardCharsets.UTF_8.name()));
            }
        } catch (Exception e) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }
}
