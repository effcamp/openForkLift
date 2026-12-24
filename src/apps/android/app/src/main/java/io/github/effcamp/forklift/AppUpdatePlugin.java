package io.github.effcamp.forklift;

import android.app.Activity;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** The page's side of the updater (lib/app-update.ts, AppUpdate). */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {
    private static WeakReference<AppUpdatePlugin> live = new WeakReference<>(null);
    /** One download or install at a time, also when Android makes the screen, and this with it, anew. */
    private static final ExecutorService work = Executors.newSingleThreadExecutor();

    @Override
    public void load() {
        live = new WeakReference<>(this);
    }

    /** What is installed, what waits, and whether Android lets this app install anything. */
    @PluginMethod
    public void state(PluginCall call) {
        Context ctx = getContext();
        PackageInfo info = AppUpdate.installed(ctx);
        long ready = AppUpdate.ready(ctx);
        ConnectivityManager net = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
        JSObject ret = new JSObject();
        ret.put("versionCode", AppUpdate.codeOf(info));
        ret.put("updatedAt", info.lastUpdateTime);
        ret.put("ready", ready);
        if (ready > 0) ret.put("readyVersion", AppUpdate.prefs(ctx).getString("readyVersion", ""));
        ret.put("refused", ready > 0 && AppUpdate.prefs(ctx).getLong("refused", 0) == ready);
        ret.put("allowed", ctx.getPackageManager().canRequestPackageInstalls());
        ret.put("metered", net == null || net.isActiveNetworkMetered());
        call.resolve(ret);
    }

    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url");
        String sha256 = call.getString("sha256", "");
        // Not call.getLong: it answers with the default for a number small enough to arrive as an int.
        long code = call.getData().optLong("versionCode");
        work.execute(() -> {
            try {
                AppUpdate.download(getContext(), url, sha256, code, (done, total) -> {
                    JSObject at = new JSObject();
                    at.put("done", done);
                    at.put("total", total);
                    notifyListeners("progress", at);
                });
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? e.toString() : e.getMessage());
            }
        });
    }

    /** Whether the app may be replaced while nobody looks at it, and from when. */
    @PluginMethod
    public void plan(PluginCall call) {
        AppUpdate.plan(getContext(), Boolean.TRUE.equals(call.getBoolean("allowed", false)), call.getData().optLong("notBefore"));
        // A change that comes while the app is already away (a rest that ended) counts from now.
        if (!AppUpdate.visible) AppUpdate.whenAway(getContext());
        call.resolve();
    }

    /** The person tapped Update. Resolves once Android has it; "failed" follows if it says no. */
    @PluginMethod
    public void install(PluginCall call) {
        work.execute(() -> {
            try {
                AppUpdate.install(getContext(), true);
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? e.toString() : e.getMessage());
            }
        });
    }

    /** Android's own page with the switch that lets this app install its updates. */
    @PluginMethod
    public void allow(PluginCall call) {
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.fromParts("package", getContext().getPackageName(), null)));
            call.resolve();
        } catch (Exception e) {
            call.reject("no such page");
        }
    }

    /** Shows Android's question about an install over the app; false when the app is not on screen. */
    static boolean confirm(Intent question) {
        AppUpdatePlugin plugin = live.get();
        Activity activity = plugin == null ? null : plugin.getActivity();
        if (question == null || activity == null || !AppUpdate.visible) return false;
        activity.startActivity(question);
        return true;
    }

    static void failed(int status, String message) {
        AppUpdatePlugin plugin = live.get();
        if (plugin == null) return;
        JSObject why = new JSObject();
        why.put("cancelled", status == android.content.pm.PackageInstaller.STATUS_FAILURE_ABORTED);
        why.put("message", message == null ? "status " + status : message);
        plugin.notifyListeners("failed", why);
    }

    @Override
    protected void handleOnStart() {
        super.handleOnStart();
        AppUpdate.visible = true;
        AppUpdate.cancelJob(getContext());
        NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(UpdateReceiver.NOTE_ID); // "tap to open": it is open
    }

    @Override
    protected void handleOnStop() {
        super.handleOnStop();
        AppUpdate.visible = false;
        AppUpdate.whenAway(getContext());
    }
}
