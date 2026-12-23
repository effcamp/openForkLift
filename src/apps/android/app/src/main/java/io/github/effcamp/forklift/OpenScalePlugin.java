package io.github.effcamp.forklift;

import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONException;

/**
 * Reads the history openScale keeps on this phone (lib/openscale.ts), through the content provider openScale
 * offers to other apps. **It only reads.** openScale has one permission for reading and writing, so Android's
 * question names both; there is no insert, update or delete in this file, and a test keeps it so.
 *
 * Nothing is asked before the person opens "Bring in openScale's history" and taps Continue.
 */
@CapacitorPlugin(
    name = "OpenScale",
    permissions = {
        @Permission(alias = OpenScalePlugin.RELEASE, strings = { OpenScalePlugin.RELEASE + ".READ_WRITE_DATA" }),
        @Permission(alias = OpenScalePlugin.OSS, strings = { OpenScalePlugin.OSS + ".READ_WRITE_DATA" })
    }
)
public class OpenScalePlugin extends Plugin {
    // openScale's two published builds. Each has a provider and a permission of its own name.
    static final String RELEASE = "com.health.openscale";
    static final String OSS = "com.health.openscale.oss";

    /** { there, permission: granted | ask | blocked } */
    @PluginMethod
    public void status(PluginCall call) {
        String app = app();
        JSObject ret = new JSObject();
        ret.put("there", app != null);
        PermissionState state = app == null ? PermissionState.PROMPT : getPermissionState(app);
        ret.put("permission", state == PermissionState.GRANTED ? "granted" : state == PermissionState.DENIED ? "blocked" : "ask");
        call.resolve(ret);
    }

    @PluginMethod
    public void allow(PluginCall call) {
        String app = app();
        if (app == null || getPermissionState(app) == PermissionState.GRANTED) status(call);
        else requestPermissionForAlias(app, call, "allowed");
    }

    @PermissionCallback
    private void allowed(PluginCall call) {
        status(call);
    }

    /** { users: [{ id, name }] } */
    @PluginMethod
    public void users(PluginCall call) {
        reading(call, app -> {
            JSArray users = new JSArray();
            try (Cursor c = query(app, "users")) {
                int id = c.getColumnIndexOrThrow("_ID");
                int name = c.getColumnIndexOrThrow("username");
                while (c.moveToNext()) {
                    JSObject u = new JSObject();
                    u.put("id", c.getLong(id));
                    u.put("name", String.valueOf(c.getString(name)));
                    users.put(u);
                }
            }
            JSObject ret = new JSObject();
            ret.put("users", users);
            return ret;
        });
    }

    /** { user } : everything openScale has of this user (OpenScaleRead.result). */
    @PluginMethod
    public void history(PluginCall call) {
        Integer user = call.getInt("user"); // getLong knows no small number
        if (user == null) {
            call.reject("no user");
            return;
        }
        reading(call, app -> {
            OpenScaleRead all = new OpenScaleRead();
            try (Cursor c = query(app, "measurements/" + user)) {
                int time = c.getColumnIndexOrThrow("datetime");
                int values = c.getColumnIndexOrThrow("values_json");
                while (c.moveToNext()) all.add(c.getLong(time), c.getString(values));
            }
            return JSObject.fromJSONObject(all.result());
        });
    }

    private interface Read {
        JSObject from(String app) throws JSONException;
    }

    /** Calls come on Capacitor's own thread, so openScale may take its time to start. */
    private void reading(PluginCall call, Read read) {
        String app = app();
        if (app == null) {
            call.reject("openScale is not on this phone", "missing");
            return;
        }
        try {
            if (api(app) < OpenScaleRead.MIN_API) call.reject("this openScale is too old", "old");
            else call.resolve(read.from(app));
        } catch (SecurityException e) {
            call.reject("not allowed", "permission");
        } catch (RuntimeException | JSONException e) {
            call.reject("openScale did not answer", "failed");
        }
    }

    private int api(String app) {
        try (Cursor c = query(app, "meta")) {
            return c.moveToFirst() ? c.getInt(c.getColumnIndexOrThrow("apiVersion")) : 0;
        } catch (IllegalArgumentException e) {
            return 0; // before it had versions
        }
    }

    /**
     * No columns are named: after an error of its own openScale answers with an empty list, which then
     * lacks some of its columns, so it is not taken for a history with nothing in it.
     */
    private Cursor query(String app, String path) {
        Cursor c = getContext().getContentResolver().query(Uri.parse("content://" + app + ".provider/" + path), null, null, null, null);
        if (c == null) throw new IllegalStateException("no answer");
        return c;
    }

    private String app() {
        for (String name : new String[] { RELEASE, OSS }) {
            try {
                getContext().getPackageManager().getPackageInfo(name, 0);
                return name;
            } catch (PackageManager.NameNotFoundException e) {
                // the next one
            }
        }
        return null;
    }
}
