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
 *
 * And the pretend tape, there from the first round with a tape on: pull (--ef cm), press, zero, around, straight,
 * inches, cm, sleep, say (--es text), strange (--ez yes), stay (--ei seconds, before it falls asleep).
 */
public class FakeScaleReceiver extends BroadcastReceiver {
    static FakeScaleRadio radio;
    static FakeTapeRadio tape;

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
        if (what.startsWith("bluetooth-")) {
            if (radio != null) radio.setOn(what.equals("bluetooth-on"));
            if (tape != null) tape.setOn(what.equals("bluetooth-on"));
            ScalePlugin.bluetoothChanged();
            return;
        }
        if (tape != null) tape(tape, what, intent);
        FakeScaleRadio fake = radio;
        if (fake == null) return;
        switch (what) {
            case "step":
                fake.stepOn(intent.getFloatExtra("kg", 80f), intent.getIntExtra("ohm", 500));
                break;
            case "away":
                fake.goAway();
                break;
            default:
        }
    }

    private static void tape(FakeTapeRadio fake, String what, Intent intent) {
        switch (what) {
            case "pull":
                fake.pull(Math.round(intent.getFloatExtra("cm", 80f) * 10) / 10.0);
                break;
            case "press":
                fake.press();
                break;
            case "zero":
                fake.zero();
                break;
            case "around":
            case "straight":
                fake.around(what.equals("around"));
                break;
            case "inches":
            case "cm":
                fake.inches(what.equals("inches"));
                break;
            case "sleep":
                fake.sleep();
                break;
            case "say":
                fake.say(String.valueOf(intent.getStringExtra("text")));
                break;
            case "strange":
                fake.tape = !intent.getBooleanExtra("yes", true);
                break;
            case "stay":
                fake.awakeMs = intent.getIntExtra("seconds", 20) * 1000L;
                break;
            default:
        }
    }
}
