package io.github.effcamp.forklift;

import android.content.Context;
import android.util.Log;
import com.capacitorjs.plugins.localnotifications.LocalNotification;
import com.capacitorjs.plugins.localnotifications.LocalNotificationManager;
import com.capacitorjs.plugins.localnotifications.NotificationStorage;
import com.getcapacitor.CapConfig;
import com.getcapacitor.JSObject;
import java.util.Collections;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * "Still training?" while the app is gone. The app plans that notification for some time after the last
 * set it knows of (lib/forgotten-phone.ts, `extra`: { forgotten: the workout, askMin, at }). A set logged
 * on the workout's card or the widget is one it does not know of yet, so the question moves with it here;
 * one that is showing goes, as it is answered.
 */
final class ForgottenAsk {
    /** ASK_NOTIFICATION_ID in lib/forgotten-phone.ts. */
    static final int ID = 3100;

    private ForgottenAsk() {}

    /**
     * The question as it is planned after a set of workout `wid` logged at `now`, with a rest of `restMs`
     * after it. Null when there is none for that workout, or it was taken back.
     */
    static JSONObject moved(JSONObject kept, String wid, long now, long restMs) {
        JSONObject extra = kept == null ? null : kept.optJSONObject("extra");
        if (extra == null || kept.optBoolean("cancelled", false)) return null;
        long askMin = extra.optLong("askMin", 0);
        if (askMin <= 0 || wid == null || wid.isEmpty() || !wid.equals(extra.optString("forgotten", ""))) return null;
        long at = now + Math.max(0, restMs) + askMin * 60_000L;
        try {
            JSONObject copy = new JSONObject(kept.toString());
            copy.getJSONObject("schedule").put("at", ReminderZone.written(at));
            copy.getJSONObject("extra").put("at", at);
            return copy;
        } catch (JSONException e) {
            return null;
        }
    }

    /** A set was logged outside the app. */
    static void setLogged(Context ctx, String wid, long now, long restMs) {
        try {
            NotificationStorage storage = new NotificationStorage(ctx);
            JSONObject next = moved(storage.getSavedNotificationAsJSObject(String.valueOf(ID)), wid, now, restMs);
            if (next == null) return;
            List<LocalNotification> one = Collections.singletonList(
                    LocalNotification.Companion.buildNotificationFromJSObject(JSObject.fromJSONObject(next)));
            storage.appendNotifications(one);
            // Takes the one showing away and sets the alarm in place of the last (as in ReminderZone).
            new LocalNotificationManager(storage, null, ctx, CapConfig.loadDefault(ctx)).schedule(null, one);
        } catch (Exception e) {
            Log.w("ForkLift", "the question about a forgotten workout not moved", e);
        }
    }
}
