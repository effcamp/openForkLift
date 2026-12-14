package io.github.effcamp.forklift;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Which build this is: "sideload" (the APK built from this repository) or "play" (Google Play).
 * The page asks once (lib/channel.js). No build updates itself.
 */
@CapacitorPlugin(name = "Channel")
public class ChannelPlugin extends Plugin {

    @PluginMethod
    public void get(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("channel", BuildConfig.CHANNEL);
        // false only in a Play build made with -PplayWithoutBackgroundLocation: no gym reminder.
        ret.put("backgroundLocation", BuildConfig.BACKGROUND_LOCATION);
        // A release build pairs with https:// servers only (lib/remote.js); a debug one may use http.
        ret.put("debug", BuildConfig.DEBUG);
        call.resolve(ret);
    }
}
