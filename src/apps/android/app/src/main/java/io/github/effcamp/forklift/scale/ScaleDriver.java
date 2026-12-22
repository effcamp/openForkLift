package io.github.effcamp.forklift.scale;

import java.util.UUID;

/**
 * What one kind of scale says and wants to hear, and nothing about Bluetooth itself. The cut is
 * openScale's (ScaleDeviceHandler): a driver sees the link, somebody to tell what it read, and what
 * is set, with who stands on the scale. Another scale is one more class like QnScale, listed in
 * ScaleDrivers. One driver serves one connection; everything is called on the main thread.
 */
interface ScaleDriver {
    /** The connection is up and the scale's services are known. */
    void connected(Link link, Callbacks tell, Settings settings);

    void received(UUID characteristic, byte[] data);

    /** The connection is over: nothing it asked for later may still come. */
    void disconnected();

    /** The connection. What is asked for is done one after the other, in this order. */
    interface Link {
        boolean has(UUID service, UUID characteristic);
        void listen(UUID service, UUID characteristic);
        void read(UUID service, UUID characteristic);
        void write(UUID service, UUID characteristic, byte[] data);
    }

    interface Callbacks {
        /** The weight while it still moves. */
        void counting(float kg);
        /** A finished weigh-in. Again, with more in it, when the scale sends the rest later. */
        void reading(ScaleReading reading);
        /** A line for "Copy details". */
        void note(String line);
    }

    /** What is set, and the time. A driver that has to remember something about its scale gets that here. */
    interface Settings {
        /** The scale's own display: pounds, or kilograms, as chosen for the scale and not the app's unit. What it sends is in kg either way. */
        boolean pounds();
        ScaleClock clock();
        /** Who stands on the scale. Asked for when it is needed: the app may only learn it during the connection. */
        Person person();
    }

    /** Who stands on the scale, for the body values. Null when the profile does not say all of it. */
    final class Person {
        final boolean male;
        final int age;
        final float heightCm;

        Person(boolean male, int age, float heightCm) {
            this.male = male;
            this.age = age;
            this.heightCm = heightCm;
        }

        @Override
        public boolean equals(Object o) {
            return o instanceof Person && ((Person) o).male == male && ((Person) o).age == age && ((Person) o).heightCm == heightCm;
        }

        @Override
        public int hashCode() {
            return age * 31 + Float.hashCode(heightCm) + (male ? 1 : 0);
        }
    }
}
