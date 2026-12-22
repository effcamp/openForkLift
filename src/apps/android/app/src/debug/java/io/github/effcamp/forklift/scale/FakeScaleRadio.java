package io.github.effcamp.forklift.scale;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

/**
 * A pretend QN scale and the Bluetooth to reach it, for the tests and for the debug build on an
 * emulator, which has no scale. It speaks the real protocol, byte for byte in the layout of the frames
 * openScale recorded, so everything above ScaleRadio is the real thing. Not in a release build.
 */
final class FakeScaleRadio implements ScaleRadio {
    static final String ADDRESS = "00:11:22:33:44:55";
    /** It falls asleep this long after the last weigh-in. */
    static final long AWAKE_MS = 20_000;
    private static final int FRAMES = 8;
    private static final long FRAME_MS = 400;

    private final ScaleClock clock;
    private Listener listener;
    private boolean on = true;

    /** What the app does with it, for the tests. */
    final List<String> asked = new ArrayList<>();
    boolean scanning;
    boolean connected;
    private boolean connecting;

    private boolean awake;
    private Runnable cancelSleep;
    private float kg;
    private int ohm;
    /** The frames still to come for the person standing there; -1: nobody. */
    private int frame = -1;
    /** Goes up with every connection: what was on its way to an earlier one is lost. */
    private int link;
    private boolean ready;

    FakeScaleRadio(ScaleClock clock) {
        this.clock = clock;
    }

    /* ---- from the outside ---- */

    /** Somebody steps on. */
    void stepOn(float kg, int ohm) {
        this.kg = kg;
        this.ohm = ohm;
        frame = 0;
        stayAwake();
        if (connected && ready) weigh(link);
        else advertise();
    }

    /** Out of reach, or the battery fell out. */
    void goAway() {
        awake = false;
        frame = -1;
        drop(8);
    }

    void setOn(boolean on) {
        this.on = on;
        if (!on) drop(8);
    }

    private void drop(int status) {
        boolean was = connected || connecting;
        disconnect();
        if (was) listener.unlinked(status);
    }

    private void stayAwake() {
        awake = true;
        if (cancelSleep != null) cancelSleep.run();
        cancelSleep = clock.later(AWAKE_MS, () -> {
            awake = false;
            drop(19);
        });
    }

    /* ---- Bluetooth ---- */

    @Override
    public boolean available() {
        return true;
    }

    @Override
    public boolean on() {
        return on;
    }

    @Override
    public void setListener(Listener listener) {
        this.listener = listener;
    }

    @Override
    public void scan(String address, boolean hard) {
        asked.add("scan " + (address == null ? "any" : address) + (hard ? " hard" : ""));
        scanning = true;
        advertise();
    }

    @Override
    public void stopScan() {
        asked.add("stop scan");
        scanning = false;
    }

    private void advertise() {
        clock.later(200, () -> {
            if (!awake || !scanning || connected || connecting) return;
            listener.seen(new Found(ADDRESS, "QN-Scale", Collections.singletonList(QnScale.SERVICE_2), -58, "pretend"));
            advertise();
        });
    }

    @Override
    public void connect(String address) {
        asked.add("connect " + address);
        int mine = ++link;
        connecting = true;
        clock.later(300, () -> {
            if (mine != link || !awake) return;
            connecting = false;
            connected = true;
            listener.linked(new FakeLink(mine));
        });
    }

    @Override
    public void disconnect() {
        if (connected || connecting) asked.add("disconnect");
        link++;
        connected = connecting = ready = false;
    }

    private void say(int mine, int... bytes) {
        byte[] data = new byte[bytes.length];
        for (int i = 0; i < bytes.length; i++) data[i] = (byte) bytes[i];
        clock.later(30, () -> {
            if (mine == link && connected) listener.received(QnScale.NOTIFY_2, QnScale.sealed(data));
        });
    }

    /** The weight goes up over a few frames, then the final one brings the resistance, over and over. */
    private void weigh(int mine) {
        if (mine != link || !connected || frame < 0) return;
        boolean done = frame >= FRAMES;
        int raw = Math.round((done ? kg : kg * (0.4f + 0.6f * frame / FRAMES)) * 100);
        int r = done ? ohm : 0;
        say(mine, 0x10, 0x0B, 0x15, raw >> 8, raw, done ? 1 : 0, r >> 8, r, r >> 8, r, 0);
        frame = frame > FRAMES + 2 ? -1 : frame + 1;
        clock.later(FRAME_MS, () -> weigh(mine));
    }

    private final class FakeLink implements ScaleDriver.Link {
        private final int mine;

        FakeLink(int mine) {
            this.mine = mine;
        }

        @Override
        public boolean has(UUID service, UUID characteristic) {
            return service.equals(QnScale.SERVICE_2) && Arrays.asList(QnScale.NOTIFY_2, QnScale.WRITE_2).contains(characteristic);
        }

        @Override
        public void read(UUID service, UUID characteristic) { }

        @Override
        public void listen(UUID service, UUID characteristic) {
            // What it is: byte 10 says the weight is in 1/100 kg.
            say(mine, 0x12, 0x0F, 0x15, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0);
        }

        @Override
        public void write(UUID service, UUID characteristic, byte[] data) {
            if (mine != link) return;
            asked.add("> " + ScaleBytes.hex(data));
            listener.note("> " + ScaleBytes.hex(data));
            if (data[0] == 0x13) say(mine, 0x14, 0x05, 0x15, 0, 0);
            else if (data[0] == 0x20) say(mine, 0x21, 0x05, 0x15, 0, 0);
            else if (data[0] == 0x22) {
                say(mine, 0x23, 0x05, 0x15, 0, 0);
                if (ready) return;
                ready = true;
                weigh(mine);
            }
        }
    }
}
