package io.github.effcamp.forklift;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

/**
 * Hands the supplement and meal reminders to the phone (frontend lib/food-reminders.ts), or takes
 * them back. See FoodReminders.
 *
 * Usage from JS:
 *   const FoodReminders = registerPlugin('FoodReminders');
 *   await FoodReminders.set({ server, headers, contract, texts, reminders, settled, scheduled });
 *   await FoodReminders.settle({ keys });   // done in the app: off the shade, no longer snoozed
 *   await FoodReminders.clear();
 */
@CapacitorPlugin(name = "FoodReminders")
public class FoodRemindersPlugin extends Plugin {

    @PluginMethod
    public void set(PluginCall call) {
        String server = call.getString("server");
        if (server == null || server.isEmpty()) {
            call.reject("server is required");
            return;
        }
        try {
            JSONObject config = new JSONObject()
                    .put("server", server)
                    .put("headers", call.getObject("headers", new JSObject()))
                    .put("contract", call.getInt("contract", 0))
                    .put("texts", call.getObject("texts", new JSObject()))
                    .put("reminders", call.getArray("reminders", new JSArray()))
                    .put("settled", call.getArray("settled", new JSArray()))
                    .put("scheduled", call.getArray("scheduled", new JSArray()));
            if (!FoodReminders.set(getContext(), config)) {
                call.reject("could not keep the reminders");
                return;
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("could not keep the reminders", e);
        }
    }

    @PluginMethod
    public void settle(PluginCall call) {
        FoodReminders.settle(getContext(), call.getArray("keys", new JSArray()), null);
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        FoodReminders.clear(getContext());
        call.resolve();
    }
}
