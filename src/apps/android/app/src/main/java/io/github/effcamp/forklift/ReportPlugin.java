package io.github.effcamp.forklift;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.PixelCopy;
import android.view.View;
import android.view.Window;
import android.webkit.WebView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * What a problem report takes from the phone (docs/PROBLEM_REPORTS.md, lib/problem-report.ts): the
 * app's own window as a picture, the device and the versions on it, and how the app's last runs
 * ended. From Android 14 it also says when the person takes a screenshot of the app.
 */
@CapacitorPlugin(name = "Report")
public class ReportPlugin extends Plugin {
    /** Android brought the activity back after closing it (MainActivity.onCreate had a saved state). */
    static boolean restored = false;

    private static final int MAX_EDGE = 2000;
    // Activity.ScreenCaptureCallback, which Android before 14 does not have.
    private Object captureCallback;

    /* ---------- the picture ---------- */

    @PluginMethod
    public void screenshot(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("no window");
            return;
        }
        activity.runOnUiThread(() -> {
            Window window = activity.getWindow();
            View view = window.getDecorView();
            if (view.getWidth() <= 0 || view.getHeight() <= 0) {
                call.reject("no window");
                return;
            }
            Bitmap full = Bitmap.createBitmap(view.getWidth(), view.getHeight(), Bitmap.Config.ARGB_8888);
            try {
                PixelCopy.request(window, full, result -> {
                    if (result == PixelCopy.SUCCESS) new Thread(() -> answer(call, full)).start();
                    else call.reject("no picture: " + result);
                }, new Handler(Looper.getMainLooper()));
            } catch (IllegalArgumentException e) {
                call.reject("no picture"); // the window has nothing drawn yet
            }
        });
    }

    private void answer(PluginCall call, Bitmap full) {
        int[] size = fit(full.getWidth(), full.getHeight(), MAX_EDGE);
        Bitmap small = Bitmap.createScaledBitmap(full, size[0], size[1], true);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        small.compress(Bitmap.CompressFormat.JPEG, 80, out);
        JSObject ret = new JSObject();
        ret.put("data", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
        call.resolve(ret);
    }

    /** `width` by `height`, made smaller where its long side is over `edge`. */
    static int[] fit(int width, int height, int edge) {
        int longest = Math.max(width, height);
        if (longest <= edge) return new int[] { width, height };
        return new int[] { Math.max(1, width * edge / longest), Math.max(1, height * edge / longest) };
    }

    /* ---------- the phone ---------- */

    @PluginMethod
    public void info(PluginCall call) {
        JSObject info = new JSObject();
        info.put("Phone", Build.MANUFACTURER + " " + Build.MODEL);
        info.put("Android", Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")");
        PackageInfo webView = WebView.getCurrentWebViewPackage();
        if (webView != null) info.put("WebView", webView.versionName);
        info.put("Build", BuildConfig.CHANNEL + (BuildConfig.DEBUG ? ", debug" : ""));
        info.put("Restored by Android", restored ? "yes: it had closed the app's screen" : "no");
        ActivityManager manager = (ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
        if (manager != null) {
            ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
            manager.getMemoryInfo(memory);
            info.put("Memory free", memory.availMem / 1048576 + " of " + memory.totalMem / 1048576 + " MB"
                    + (memory.lowMemory ? ", low" : ""));
            if (Build.VERSION.SDK_INT >= 30) lastExits(manager, info);
        }
        JSObject ret = new JSObject();
        ret.put("info", info);
        call.resolve(ret);
    }

    @androidx.annotation.RequiresApi(30)
    private void lastExits(ActivityManager manager, JSObject info) {
        List<ApplicationExitInfo> exits = manager.getHistoricalProcessExitReasons(null, 0, 16);
        SimpleDateFormat clock = new SimpleDateFormat("MM-dd HH:mm:ss", Locale.ROOT);
        int n = 1;
        for (ApplicationExitInfo e : exits) {
            // The page's own sandboxed processes end all the time.
            if (!getContext().getPackageName().equals(e.getProcessName())) continue;
            if (n > 3) break;
            String description = e.getDescription();
            info.put("Last run ended" + (n == 1 ? "" : " (" + n + ")"),
                    clock.format(new Date(e.getTimestamp())) + " " + exitReason(e.getReason())
                            + (description == null ? "" : ", " + description)
                            + ", " + e.getPss() / 1024 + " MB, " + importance(e.getImportance()));
            n++;
        }
    }

    /** ApplicationExitInfo's reasons, in words. */
    static String exitReason(int reason) {
        switch (reason) {
            case 1: return "closed itself";
            case 2: return "killed by a signal";
            case 3: return "killed for low memory";
            case 4: return "crashed";
            case 5: return "crashed in native code";
            case 6: return "stopped responding";
            case 7: return "failed to start";
            case 8: return "a permission was changed";
            case 9: return "used too much of the phone";
            case 10: return "closed by the person";
            case 11: return "closed in the system's settings";
            case 12: return "something it depends on died";
            case 13: return "closed by the system";
            case 14: return "frozen and then closed";
            case 15: return "its package changed state";
            case 16: return "updated";
            default: return "reason " + reason;
        }
    }

    private static String importance(int importance) {
        if (importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND) return "on screen";
        if (importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE) return "visible";
        return "in the background";
    }

    /* ---------- a screenshot by the person ---------- */

    @Override
    protected void handleOnStart() {
        super.handleOnStart();
        if (Build.VERSION.SDK_INT < 34 || getActivity() == null || captureCallback != null) return;
        Activity.ScreenCaptureCallback callback = () -> notifyListeners("screenshotTaken", new JSObject());
        getActivity().registerScreenCaptureCallback(getActivity().getMainExecutor(), callback);
        captureCallback = callback;
    }

    @Override
    protected void handleOnStop() {
        super.handleOnStop();
        if (Build.VERSION.SDK_INT < 34 || getActivity() == null || captureCallback == null) return;
        getActivity().unregisterScreenCaptureCallback((Activity.ScreenCaptureCallback) captureCallback);
        captureCallback = null;
    }
}
