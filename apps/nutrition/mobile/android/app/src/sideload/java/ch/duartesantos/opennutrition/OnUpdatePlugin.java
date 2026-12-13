package ch.duartesantos.opennutrition;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Updates from inside the app (Settings, Updates). check() asks the project site for the newest
 * build; install() downloads that APK, makes sure it is the file the site described (SHA-256) and
 * this very app in a newer build, and hands it to Android's installer. Android asks the person
 * once to allow installs from this app, and then installs over the old build: data stays.
 *
 * Answers are plain data. Errors carry a code the page turns into a sentence:
 * offline, server, space, checksum, package, permission, busy.
 */
@CapacitorPlugin(name = "OnUpdate")
public class OnUpdatePlugin extends Plugin {

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy = new AtomicBoolean(false);

    private JSObject describe(Updates.Release r) {
        Context ctx = getContext();
        JSObject o = new JSObject();
        o.put("version", Updates.installedVersion(ctx));
        o.put("build", Updates.installedBuild(ctx));
        if (r != null) {
            JSObject latest = new JSObject();
            latest.put("version", r.version);
            latest.put("build", r.build);
            latest.put("size", r.size);
            latest.put("notes", r.notes);
            o.put("latest", latest);
            o.put("available", Updates.isNewer(ctx, r));
            o.put("tooOld", r.build > Updates.installedBuild(ctx) && Build.VERSION.SDK_INT < r.minSdk);
        }
        return o;
    }

    /** The installed build, without asking anyone. */
    @PluginMethod
    public void info(PluginCall call) {
        call.resolve(describe(null));
    }

    @PluginMethod
    public void check(PluginCall call) {
        io.execute(() -> {
            try {
                call.resolve(describe(Updates.fetch()));
            } catch (Updates.UpdateException e) {
                call.reject(e.getMessage(), e.code);
            }
        });
    }

    /** Was the app opened from the "update available" notification? Asked once, then forgotten. */
    @PluginMethod
    public void opened(PluginCall call) {
        JSObject o = new JSObject();
        Intent intent = getActivity().getIntent();
        boolean from = intent != null && intent.getBooleanExtra(Updates.EXTRA_OPEN_UPDATES, false);
        if (from) intent.removeExtra(Updates.EXTRA_OPEN_UPDATES);
        o.put("fromNotification", from);
        o.put("installing", intent != null && intent.getBooleanExtra(Updates.EXTRA_INSTALL, false) && from);
        call.resolve(o);
    }

    @PluginMethod
    public void install(PluginCall call) {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= 26 && !ctx.getPackageManager().canRequestPackageInstalls()) {
            // Android's own switch "allow from this source"; the person comes back and taps again
            try {
                Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
                getActivity().startActivity(i);
            } catch (Exception e) {
                // no such screen on this phone: the installer asks by itself
            }
            call.reject("Allow openNutrition to install updates, then tap again", "permission");
            return;
        }
        if (!busy.compareAndSet(false, true)) {
            call.reject("An update is already downloading", "busy");
            return;
        }
        io.execute(() -> {
            try {
                Updates.Release r = Updates.fetch();
                if (!Updates.isNewer(ctx, r)) {
                    call.reject("This is already the newest version", "current");
                    return;
                }
                File apk = Updates.obtain(ctx, r, (percent, bytes) -> {
                    JSObject p = new JSObject();
                    p.put("percent", percent);
                    p.put("bytes", bytes);
                    notifyListeners("progress", p);
                });
                getActivity().startActivity(Updates.installIntent(ctx, apk));
                call.resolve(new JSObject().put("started", true));
            } catch (Updates.UpdateException e) {
                call.reject(e.getMessage(), e.code);
            } catch (Exception e) {
                call.reject("The installer could not be opened", "installer");
            } finally {
                busy.set(false);
            }
        });
    }
}
