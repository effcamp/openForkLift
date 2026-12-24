package io.github.effcamp.forklift.scale;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/**
 * A pretend RF-BMF01 and the Bluetooth to reach it, for the tests and for the debug build on an emulator. It does
 * what the captures of ha-renpho-smart-tape show: ten messages a second, four of them for a press, empty ones while
 * it reads 0, and it falls asleep. Not in a release build.
 */
final class FakeTapeRadio implements ScaleRadio {
    static final String ADDRESS = "00:11:22:33:44:66";
    static final long EVERY_MS = 100;
    static final int PRESS = 4;

    private final ScaleClock clock;
    private Listener listener;
    private boolean on = true;

    /** What the app does with it, for the tests. */
    final List<String> asked = new ArrayList<>();
    boolean scanning;
    boolean connected;
    private boolean connecting;
    String name = "ES-Tape";
    String extra = "maker 1a10: 00 08 00 0a 66 55 44 33 22 11 01 03";
    /** False: it calls itself a tape and has other services. */
    boolean tape = true;
    /** It falls asleep this long after it was last touched. */
    long awakeMs = 20_000;

    /** It is there, but no connection comes to be. */
    boolean silent;

    private boolean awake;
    private Runnable cancelSleep;
    private double cm;
    private boolean around = true;
    private boolean inches;
    private int pressing;
    private int beats;
    /** Goes up with every connection: what was on its way to an earlier one is lost. */
    private int link;

    FakeTapeRadio(ScaleClock clock) {
        this.clock = clock;
    }

    /* ---- from the outside ---- */

    /** Pulled out to this length, as its display would show it. */
    void pull(double cm) {
        this.cm = cm;
        touch();
    }

    void press() {
        pressing = PRESS;
        touch();
    }

    /** The button held: from here on it counts from 0, and says so like a press. */
    void zero() {
        cm = 0;
        press();
    }

    void around(boolean around) {
        this.around = around;
        touch();
    }

    void inches(boolean inches) {
        this.inches = inches;
        touch();
    }

    void sleep() {
        if (cancelSleep != null) cancelSleep.run();
        cancelSleep = null;
        awake = false;
        pressing = 0;
        drop(8);
    }

    /** Any message at all. */
    void say(String raw) {
        if (connected) listener.received(TapeSession.NOTIFY, raw.getBytes(StandardCharsets.ISO_8859_1));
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

    private void touch() {
        awake = true;
        if (cancelSleep != null) cancelSleep.run();
        cancelSleep = clock.later(awakeMs, this::sleep);
        advertise();
        if (connecting) answer(link);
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
        asked.add("scan");
        scanning = true;
        advertise();
    }

    @Override
    public void stopScan() {
        asked.add("stop scan");
        scanning = false;
    }

    private void advertise() {
        clock.later(150, () -> {
            if (!awake || !on || !scanning || connected || connecting) return;
            listener.seen(new Found(ADDRESS, name, Collections.emptyList(), -52, extra));
            advertise();
        });
    }

    @Override
    public void connect(String address) {
        asked.add("connect");
        int mine = ++link;
        connecting = true;
        answer(mine);
    }

    /** At once when it is awake, else as soon as it wakes. */
    private void answer(int mine) {
        clock.later(300, () -> {
            if (mine != link || !connecting || !awake || silent) return;
            connecting = false;
            connected = true;
            listener.note("service " + (tape ? TapeSession.SERVICE : "180f"));
            listener.linked(new FakeLink(mine));
        });
    }

    @Override
    public void disconnect() {
        if (connected || connecting) asked.add("disconnect");
        link++;
        connected = connecting = false;
    }

    private void talk(int mine) {
        if (mine != link || !connected) return;
        boolean pressed = pressing > 0;
        if (pressed) pressing--;
        String line = String.format(Locale.ROOT, "*%05d;00000;000%d%s%s\n", Math.round(cm * 100), around ? 1 : 0, pressed ? "S" : "P", inches ? "I" : "M");
        if (cm == 0 && ++beats % 3 == 0) say(new String(new byte[20], StandardCharsets.ISO_8859_1));
        if (mine == link) say(line);
        clock.later(EVERY_MS, () -> talk(mine));
    }

    private final class FakeLink implements ScaleDriver.Link {
        private final int mine;

        FakeLink(int mine) {
            this.mine = mine;
        }

        @Override
        public boolean has(UUID service, UUID characteristic) {
            return tape && service.equals(TapeSession.SERVICE) && characteristic.equals(TapeSession.NOTIFY);
        }

        @Override
        public void listen(UUID service, UUID characteristic) {
            asked.add("listen");
            clock.later(50, () -> talk(mine));
        }

        @Override
        public void read(UUID service, UUID characteristic) { }

        @Override
        public void write(UUID service, UUID characteristic, byte[] data) {
            asked.add("write");
        }
    }
}
