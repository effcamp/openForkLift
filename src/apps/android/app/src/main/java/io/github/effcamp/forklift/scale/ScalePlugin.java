package io.github.effcamp.forklift.scale;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.lang.ref.WeakReference;

/**
 * The page's side of the scale (lib/scale.ts). Nothing is asked, searched or registered until the page
 * calls allow, find or listen, which it only does with the switch in Settings on.
 *
 * It keeps nothing: which scale is yours is the page's to remember, and a weigh-in goes to the page
 * and is forgotten, except for the lines of details(), in memory (ScaleTrace).
 *
 * The session runs on the main thread, and the calls come on Capacitor's own, so each is handed over.
 */
@CapacitorPlugin(
    name = "Scale",
    permissions = @Permission(alias = ScalePlugin.NEARBY, strings = { Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT })
)
public class ScalePlugin extends Plugin implements ScaleSession.Listener {
    static final String NEARBY = "nearby";
    private static WeakReference<ScalePlugin> live = new WeakReference<>(null);

    private final Handler main = new Handler(Looper.getMainLooper());
    private ScaleRadio radio;
    private ScaleSession session;
    private BroadcastReceiver receiver;
    private boolean visible;

    @Override
    public void load() {
        live = new WeakReference<>(this);
    }

    /* ---- what the page calls ---- */

    /** { on }, whether the switch is: { supported, permission: granted | ask | blocked, bluetooth, where } */
    @PluginMethod
    public void state(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        main.post(() -> {
            if (on) watchBluetooth();
            // Back from the phone's settings, the permission may be there now.
            if (session != null) session.allowed(granted());
            call.resolve(stateNow());
        });
    }

    /** Asks for "nearby devices". Android shows the question at most twice; after that the answer is "blocked". */
    @PluginMethod
    public void allow(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || granted()) state(call);
        else requestPermissionForAlias(NEARBY, call, "allowed");
    }

    @PermissionCallback
    private void allowed(PluginCall call) {
        state(call);
    }

    /** Android's own question whether Bluetooth may be switched on. */
    @PluginMethod
    public void enableBluetooth(PluginCall call) {
        main.post(() -> {
            if (radio().on() || !granted()) {
                call.resolve(stateNow());
                return;
            }
            try {
                startActivityForResult(call, new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), "enabled");
            } catch (RuntimeException e) {
                call.resolve(stateNow());
            }
        });
    }

    @ActivityCallback
    private void enabled(PluginCall call, ActivityResult result) {
        if (call != null) state(call);
    }

    /** Looks for any scale we know for a minute: `found` events, then `searchOver`. */
    @PluginMethod
    public void find(PluginCall call) {
        main.post(() -> {
            if (!radio().available()) {
                call.reject("not on this phone");
                return;
            }
            session().find();
            call.resolve(stateNow());
        });
    }

    /** { address, kind, display: kg | lb, person?: { male, age, heightCm } }: waits for this scale until stop(). */
    @PluginMethod
    public void listen(PluginCall call) {
        String address = call.getString("address", "");
        String kind = call.getString("kind", "");
        boolean pounds = "lb".equals(call.getString("display"));
        JSObject p = call.getObject("person");
        ScaleDriver.Person person = p == null
                ? null
                : new ScaleDriver.Person(p.optBoolean("male"), p.optInt("age"), (float) p.optDouble("heightCm"));
        main.post(() -> {
            if (!radio().available() || !BluetoothAdapter.checkBluetoothAddress(address) || !ScaleDrivers.knows(kind)) {
                call.reject("no such scale");
                return;
            }
            session().listen(address, kind, pounds, person);
            call.resolve(stateNow());
        });
    }

    /** { on }: with the switch still on, Bluetooth going on and off is still heard. */
    @PluginMethod
    public void stop(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        main.post(() -> {
            if (session != null) session.stop();
            if (!on) unwatchBluetooth();
            call.resolve(stateNow());
        });
    }

    /** Forgets the lines of details(). */
    @PluginMethod
    public void clear(PluginCall call) {
        main.post(() -> {
            if (session != null) session.trace.clear();
            call.resolve();
        });
    }

    /** What the last connection did, line by line. Holds weights. */
    @PluginMethod
    public void details(PluginCall call) {
        main.post(() -> {
            JSObject ret = new JSObject();
            ret.put("text", session == null ? "" : session.trace.text());
            ret.put("phone", Build.MANUFACTURER + " " + Build.MODEL + ", Android " + Build.VERSION.RELEASE);
            call.resolve(ret);
        });
    }

    /* ---- what the page hears ---- */

    @Override
    public void changed() {
        notifyListeners("state", stateNow());
    }

    @Override
    public void found(ScaleRadio.Found found, String kind) {
        JSObject it = new JSObject();
        it.put("address", found.address);
        it.put("name", found.name);
        it.put("kind", kind);
        notifyListeners("found", it);
    }

    @Override
    public void searchOver() {
        notifyListeners("searchOver", new JSObject());
    }

    @Override
    public void counting(float kg) {
        JSObject it = new JSObject();
        it.put("kg", rounded(kg));
        notifyListeners("counting", it);
    }

    @Override
    public void reading(ScaleReading r) {
        JSObject it = new JSObject();
        it.put("kg", rounded(r.kg));
        it.put("ohm", rounded(r.ohm));
        if (r.body != null) {
            JSObject body = new JSObject();
            put(body, "fat", r.body.fatPercent);
            put(body, "water", r.body.waterPercent);
            put(body, "muscle", r.body.musclePercent);
            put(body, "bone", r.body.boneKg);
            put(body, "lean", r.body.leanKg);
            put(body, "bmi", r.body.bmi);
            put(body, "bmr", r.body.restingKcal);
            it.put("body", body);
        }
        notifyListeners("reading", it);
    }

    @Override
    public void gone() {
        notifyListeners("gone", new JSObject());
    }

    /** What is not known is left out. */
    private static void put(JSObject body, String name, float v) {
        if (!Float.isNaN(v)) body.put(name, rounded(v));
    }

    /** Two places: a float's own digits would show as 81.4000015. */
    private static double rounded(float v) {
        return Math.round(v * 100.0) / 100.0;
    }

    /* ---- the phone ---- */

    private boolean granted() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && getPermissionState(NEARBY) == PermissionState.GRANTED;
    }

    private JSObject stateNow() {
        boolean supported = radio().available();
        JSObject ret = new JSObject();
        ret.put("supported", supported);
        ret.put("permission", granted() ? "granted" : supported && getPermissionState(NEARBY) == PermissionState.DENIED ? "blocked" : "ask");
        ret.put("bluetooth", radio().on());
        ret.put("where", session == null ? "off" : session.where());
        return ret;
    }

    private ScaleRadio radio() {
        if (radio == null) radio = ScaleRadios.of(getContext());
        return radio;
    }

    private ScaleSession session() {
        if (session == null) {
            session = new ScaleSession(radio(), new PhoneClock(), this);
            session.visible(visible);
        }
        session.allowed(granted());
        watchBluetooth();
        return session;
    }

    private void watchBluetooth() {
        if (receiver != null || !radio().available()) return;
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                heardBluetooth();
            }
        };
        ContextCompat.registerReceiver(getContext(), receiver, new IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    private void unwatchBluetooth() {
        if (receiver != null) getContext().unregisterReceiver(receiver);
        receiver = null;
    }

    /** The page hears it also when nothing is going on: it then says so, or starts to search. */
    private void heardBluetooth() {
        if (session != null) session.bluetoothChanged();
        changed();
    }

    /** The debug build's pretend scale has no Bluetooth of its own to switch off. */
    static void bluetoothChanged() {
        ScalePlugin plugin = live.get();
        if (plugin != null) plugin.heardBluetooth();
    }

    private void end() {
        if (session != null) session.stop();
        unwatchBluetooth();
    }

    @Override
    protected void handleOnStart() {
        super.handleOnStart();
        visible = true;
        if (session != null) {
            session.allowed(granted());
            session.visible(true);
        }
        // Back from the phone's settings, the permission or Bluetooth may be another. The page hears it from
        // here: its own visibilitychange does not always come.
        if (hasListeners("state")) changed();
    }

    @Override
    protected void handleOnStop() {
        super.handleOnStop();
        visible = false;
        if (session != null) session.visible(false);
    }

    @Override
    protected void handleOnDestroy() {
        end();
        super.handleOnDestroy();
    }
}
