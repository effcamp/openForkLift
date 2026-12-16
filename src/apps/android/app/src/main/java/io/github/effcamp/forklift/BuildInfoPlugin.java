package io.github.effcamp.forklift;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Whether this is a debug or a release APK. The page asks once (lib/build-info.ts). */
@CapacitorPlugin(name = "BuildInfo")
public class BuildInfoPlugin extends Plugin {

    @PluginMethod
    public void get(PluginCall call) {
        JSObject ret = new JSObject();
        // A release build pairs with https:// servers only (lib/remote.ts); a debug one may use http.
        ret.put("debug", BuildConfig.DEBUG);
        call.resolve(ret);
    }
}
