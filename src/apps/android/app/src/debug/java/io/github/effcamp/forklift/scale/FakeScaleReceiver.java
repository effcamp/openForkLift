package io.github.effcamp.forklift.scale;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

/**
 * Stands on the pretend scale from the outside, in the debug build only: this class, the pretend scale
 * and their manifest are in src/debug, which a release build does not contain. e2e/README.md has the
 * commands. Only adb may send them (android.permission.DUMP).
 *
 *   adb shell am broadcast -n io.github.effcamp.forklift.test/io.github.effcamp.forklift.scale.FakeScaleReceiver \
 *     --es do step --ef kg 81.4 --ei ohm 520
 */
public class FakeScaleReceiver extends BroadcastReceiver {
    static FakeScaleRadio radio;

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("fake_scale", Context.MODE_PRIVATE);
    }

    static boolean isOn(Context context) {
        return prefs(context).getBoolean("on", false);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        String what = String.valueOf(intent.getStringExtra("do"));
        // From the app's next start on.
        if (what.equals("on") || what.equals("off")) {
            prefs(context).edit().putBoolean("on", what.equals("on")).commit();
            return;
        }
        FakeScaleRadio fake = radio;
        if (fake == null) return;
        switch (what) {
            case "step":
                fake.stepOn(intent.getFloatExtra("kg", 80f), intent.getIntExtra("ohm", 500));
                break;
            case "away":
                fake.goAway();
                break;
            case "bluetooth-off":
            case "bluetooth-on":
                fake.setOn(what.equals("bluetooth-on"));
                ScalePlugin.bluetoothChanged();
                break;
            default:
        }
    }
}
