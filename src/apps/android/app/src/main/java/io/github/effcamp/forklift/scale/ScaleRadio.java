package io.github.effcamp.forklift.scale;

import java.util.Collections;
import java.util.List;
import java.util.UUID;

/**
 * Bluetooth as ScaleSession uses it: AndroidScaleRadio on a phone, and in a debug build
 * FakeScaleRadio when it was asked for. Everything is called, and answers, on the main thread.
 */
interface ScaleRadio {
    /** This phone can do it at all: Android 12 or newer, with Bluetooth Low Energy. */
    boolean available();
    /** Bluetooth is switched on. */
    boolean on();

    void setListener(Listener listener);

    /** Starts looking: for this one scale, or for any (null). `hard` finds it sooner and uses more battery. */
    void scan(String address, boolean hard);
    void stopScan();

    void connect(String address);
    /** Ends the connection, or the attempt. The listener hears nothing more about it. */
    void disconnect();

    interface Listener {
        void seen(Found found);
        void scanFailed(int code);
        void linked(ScaleDriver.Link link);
        void received(UUID characteristic, byte[] data);
        /** It ended by itself, or never came to be. */
        void unlinked(int status);
        void note(String line);
    }

    /** A device that says it is there. */
    final class Found {
        final String address;
        final String name;
        final List<UUID> services;
        final int rssi;
        /** The makers' data in the advertisement, as text for the details. */
        final String extra;

        Found(String address, String name, List<UUID> services, int rssi, String extra) {
            this.address = address;
            this.name = name == null ? "" : name;
            this.services = services == null ? Collections.emptyList() : services;
            this.rssi = rssi;
            this.extra = extra == null ? "" : extra;
        }
    }
}
