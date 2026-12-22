package io.github.effcamp.forklift.scale;

import android.content.Context;

/** Which Bluetooth the debug build uses: the phone's, or the pretend scale once FakeScaleReceiver was told "on". */
final class ScaleRadios {
    private ScaleRadios() { }

    static ScaleRadio of(Context context) {
        if (!FakeScaleReceiver.isOn(context)) return new AndroidScaleRadio(context);
        FakeScaleRadio fake = new FakeScaleRadio(new PhoneClock());
        FakeScaleReceiver.radio = fake;
        return fake;
    }
}
