package io.github.effcamp.forklift.scale;

/** The scales ForkLift knows, by a short name that is remembered with the chosen scale. */
final class ScaleDrivers {
    private ScaleDrivers() { }

    static final String QN = "qn";

    /** Which kind this device is, or null when it is not a scale we know. */
    static String kindOf(ScaleRadio.Found found) {
        return QnScale.recognises(found) ? QN : null;
    }

    static boolean knows(String kind) {
        return QN.equals(kind);
    }

    /** A new driver, for one connection. */
    static ScaleDriver of(String kind) {
        if (QN.equals(kind)) return new QnScale();
        throw new IllegalArgumentException("no driver for " + kind);
    }
}
