package io.github.effcamp.forklift.scale;

import android.content.Context;

/** Which Bluetooth the app uses. The debug build has another one of these, with a pretend scale and tape. */
final class ScaleRadios {
    private ScaleRadios() { }

    static ScaleRadio of(Context context) {
        return new AndroidScaleRadio(context, true);
    }

    /** The tape's messages fit without asking for longer ones, and none of its readers did. */
    static ScaleRadio tape(Context context) {
        return new AndroidScaleRadio(context, false);
    }
}
