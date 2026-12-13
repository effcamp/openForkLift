package ch.duartesantos.opennutrition;

import android.content.Intent;
import com.getcapacitor.BridgeActivity;
import java.io.File;

/**
 * The APK handed out as a file (and through the project site): it updates itself. Twice a day it
 * looks at https://opennutrition.ch/app/version.json, and Settings → Updates installs a newer
 * build (OnUpdatePlugin, Updates, UpdateWorker). The Google Play build has its own Channel, which
 * leaves all of that out: Play updates its apps itself and does not allow an app to do it.
 */
final class Channel {
    static final String NAME = "sideload";

    private Channel() {}

    /** Before super.onCreate: the plugins only this build has. */
    static void registerPlugins(BridgeActivity activity) {
        activity.registerPlugin(OnUpdatePlugin.class);
    }

    /** After the bridge is up. */
    static void started(BridgeActivity activity) {
        // a look at the project site twice a day: one notification when a newer build is out
        Updates.schedule(activity);
        new Thread(() -> Updates.cleanup(activity)).start();
        handle(activity, activity.getIntent());
    }

    /**
     * Opened from "update ready, tap to install": straight to Android's installer. When Android
     * first wants the "install from this app" permission, the page takes over instead (Settings,
     * Updates, which explains it), so the extra is left for OnUpdate.opened().
     */
    static void handle(BridgeActivity activity, Intent intent) {
        if (intent == null || !intent.getBooleanExtra(Updates.EXTRA_INSTALL, false)) return;
        if (!Updates.mayInstall(activity)) return;
        new Thread(() -> {
            File apk = Updates.readyAny(activity);
            if (apk == null) return;
            activity.runOnUiThread(() -> {
                try {
                    intent.removeExtra(Updates.EXTRA_INSTALL);
                    activity.startActivity(Updates.installIntent(activity, apk));
                } catch (Exception e) {
                    // the page's Updates screen is still there to try again
                }
            });
        }).start();
    }
}
