package io.github.effcamp.forklift.scale;

import static io.github.effcamp.forklift.scale.ScaleBytes.hex;
import static io.github.effcamp.forklift.scale.ScaleBytes.shortId;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

/**
 * When to look for the scale, when to connect, and when to stop. No Android in it: the phone's
 * Bluetooth is a ScaleRadio and the time a ScaleClock, so the tests play a whole weigh-in. Everything
 * runs on the main thread.
 *
 * How hard it listens. Only while the app is on the screen, for one known address:
 *  - the first minute after the app was opened, or after a weigh-in, at full strength (Android's "low
 *    latency"), because that is when somebody steps on;
 *  - after that "balanced", about a quarter of the time, which finds a scale a few seconds later;
 *  - each scan is started anew before ten minutes are over, when Android would turn it into one that
 *    finds nothing by itself; and never more than four are started in half a minute, since the fifth is
 *    the last one Android allows and it stays silent about the sixth.
 *
 * Every wait has an end: the search, the attempt to connect, a scale that is quiet, and a connection
 * that never stops talking.
 */
final class ScaleSession implements ScaleRadio.Listener {
    static final long HARD_MS = 60_000;
    static final long RENEW_MS = 9 * 60_000;
    static final long FIND_MS = 60_000;
    static final int SCANS = 4;
    static final long SCANS_IN_MS = 31_000;
    /** openScale waits this long too between finding the scale and connecting. */
    static final long BEFORE_CONNECT_MS = 650;
    static final long LINK_MS = 15_000;
    static final long QUIET_MS = 30_000;
    static final long LONGEST_MS = 5 * 60_000;
    /** The same weight again on a new connection within this time is the same weigh-in. */
    static final long REPEAT_MS = 90_000;
    static final float REPEAT_KG = 0.15f;
    private static final long AFTER_READING_MS = 3_000;
    /** Between attempts that brought nothing, longer each time. */
    static final long[] AGAIN_MS = { 1_500, 1_500, 5_000, 15_000, 30_000 };

    /** What the page hears. */
    interface Listener {
        /** Something about where() changed. */
        void changed();
        void found(ScaleRadio.Found found, String kind);
        void searchOver();
        void counting(float kg);
        void reading(ScaleReading reading);
        /** The scale is gone, or the connection to it. */
        void gone();
    }

    /** What the person asked for. */
    private enum Wanted { NOTHING, FIND, LISTEN }

    private final ScaleRadio radio;
    private final ScaleClock clock;
    private final Listener page;
    final ScaleTrace trace;

    private Wanted wanted = Wanted.NOTHING;
    private boolean visible;
    private boolean allowed;
    private String address;
    private String kind;
    private boolean pounds;
    private ScaleDriver.Person person;

    private String where = "off";
    private final Deque<Long> starts = new ArrayDeque<>();
    private final Set<String> told = new HashSet<>();
    /** The scan running now, or null. */
    private Boolean scanningHard;
    private long hardUntil;
    /** One timer for the next step of whatever is going on, one for the end of it. */
    private Runnable cancelNext;
    private Runnable cancelEnd;
    private int inVain;

    /** While connecting and connected. */
    private boolean busy;
    private ScaleDriver driver;
    private long linkedAt;
    private boolean counted;
    private int readings;
    private float lastKg;
    private long lastAt;

    ScaleSession(ScaleRadio radio, ScaleClock clock, Listener page) {
        this.radio = radio;
        this.clock = clock;
        this.page = page;
        trace = new ScaleTrace(clock);
        radio.setListener(this);
    }

    /* ---- what the page and the phone say ---- */

    /** Looks for any scale we know, for a minute. */
    void find() {
        quit();
        wanted = Wanted.FIND;
        told.clear();
        go();
        if (scanning() || cancelNext != null) cancelEnd = clock.later(FIND_MS, this::searchOver);
        else searchOver();
    }

    /** Waits for this scale from now on. Asked again with the same scale, it only takes over the rest. */
    void listen(String address, String kind, boolean pounds, ScaleDriver.Person person) {
        this.pounds = pounds;
        this.person = person;
        if (wanted == Wanted.LISTEN && address.equals(this.address)) {
            go();
            return;
        }
        quit();
        wanted = Wanted.LISTEN;
        this.address = address;
        this.kind = kind;
        inVain = 0;
        hardUntil = clock.now() + HARD_MS;
        go();
    }

    void stop() {
        quit();
        wanted = Wanted.NOTHING;
        go();
    }

    /** The app came to the screen or left it. */
    void visible(boolean now) {
        if (visible == now) return;
        visible = now;
        if (now) {
            inVain = 0;
            hardUntil = clock.now() + HARD_MS;
        }
        go();
    }

    /** Whether the person lets the app use Bluetooth. Asked again whenever it may have changed. */
    void allowed(boolean now) {
        allowed = now;
        go();
    }

    /** Bluetooth was switched on or off. */
    void bluetoothChanged() {
        go();
    }

    /** off, blocked, bluetooth, away, searching, listening, waiting, connecting or connected. */
    String where() {
        return where;
    }

    boolean wantsAnything() {
        return wanted != Wanted.NOTHING;
    }

    /* ---- the next step ---- */

    private void go() {
        String why = wanted == Wanted.NOTHING ? "off"
                : !allowed ? "blocked"
                : !radio.on() ? "bluetooth"
                : !visible ? "away"
                : null;
        if (why != null) {
            quit();
            // A search ends here, and its minute with it. Not with searchOver: nothing says there is no
            // scale. The page starts another one when nothing is in the way.
            if (wanted == Wanted.FIND) wanted = Wanted.NOTHING;
            at(why);
            return;
        }
        if (busy || scanning() || cancelNext != null) return;
        scan();
    }

    private boolean scanning() {
        return scanningHard != null;
    }

    private void scan() {
        long wait = quota();
        if (wait > 0) {
            at(wanted == Wanted.FIND ? "searching" : "listening");
            next(wait, this::scan);
            return;
        }
        long now = clock.now();
        boolean hard = wanted == Wanted.FIND || now < hardUntil;
        starts.addLast(now);
        scanningHard = hard;
        trace.line("looking" + (hard ? "" : ", balanced"));
        at(wanted == Wanted.FIND ? "searching" : "listening");
        next(hard && wanted == Wanted.LISTEN ? Math.max(1_000, hardUntil - now) : RENEW_MS, this::renew);
        radio.scan(wanted == Wanted.FIND ? null : address, hard);
    }

    private void renew() {
        inVain = 0; // it has been quiet for a while: a scale that shows up now is a new chance
        stopScan();
        scan();
    }

    /** How long until another scan may start. */
    private long quota() {
        long now = clock.now();
        while (!starts.isEmpty() && now - starts.peekFirst() >= SCANS_IN_MS) starts.removeFirst();
        return starts.size() < SCANS ? 0 : SCANS_IN_MS - (now - starts.peekFirst());
    }

    private void stopScan() {
        if (!scanning()) return;
        scanningHard = null;
        radio.stopScan();
    }

    /** Ends whatever goes on, without a word from the radio afterwards. */
    private void quit() {
        dropTimers();
        stopScan();
        if (busy) {
            trace.line("we ended it");
            over();
        }
    }

    private void searchOver() {
        if (wanted != Wanted.FIND) return;
        quit();
        wanted = Wanted.NOTHING;
        at("off");
        page.searchOver();
    }

    /* ---- what the radio says ---- */

    @Override
    public void seen(ScaleRadio.Found found) {
        if (busy || !scanning()) return;
        if (wanted == Wanted.FIND) {
            String is = ScaleDrivers.kindOf(found);
            if (is == null || !told.add(found.address)) return;
            trace.line("found " + described(found));
            page.found(found, is);
            return;
        }
        if (!found.address.equals(address)) return;
        dropTimers();
        stopScan();
        trace.line("found " + described(found));
        trace.connection();
        busy = true;
        driver = ScaleDrivers.of(kind);
        counted = false;
        readings = 0;
        linkedAt = 0;
        at("connecting");
        end(BEFORE_CONNECT_MS + LINK_MS, "no connection in time");
        next(BEFORE_CONNECT_MS, () -> radio.connect(address));
    }

    @Override
    public void scanFailed(int code) {
        if (!scanning()) return;
        trace.line("Android refused to look, code " + code);
        stopScan();
        again();
    }

    @Override
    public void linked(ScaleDriver.Link link) {
        if (!busy) return;
        linkedAt = clock.now();
        trace.line("connected");
        at("connected");
        quietFrom();
        driver.connected(link, tell, settings);
    }

    @Override
    public void received(UUID characteristic, byte[] data) {
        if (!busy || linkedAt == 0) return;
        trace.line("< " + shortId(characteristic) + "  " + hex(data));
        quietFrom();
        driver.received(characteristic, data);
    }

    @Override
    public void unlinked(int status) {
        if (!busy) return;
        trace.line((linkedAt == 0 ? "no connection" : "the scale ended it") + ", code " + status);
        endAndGoOn();
    }

    @Override
    public void note(String line) {
        trace.line(line);
    }

    /* ---- one connection ---- */

    private final ScaleDriver.Callbacks tell = new ScaleDriver.Callbacks() {
        @Override
        public void counting(float kg) {
            if (!busy) return;
            counted = true;
            page.counting(kg);
        }

        @Override
        public void reading(ScaleReading r) {
            if (!busy) return;
            long now = clock.now();
            // The scale still has the last weigh-in when we come back to it: that is no new one.
            boolean repeat = !counted && readings == 0 && lastKg > 0
                    && Math.abs(r.kg - lastKg) < REPEAT_KG && now - lastAt < REPEAT_MS;
            readings++;
            if (repeat) {
                trace.line("the same weigh-in as before, not shown");
                return;
            }
            lastKg = r.kg;
            lastAt = now;
            trace.line("weigh-in: " + r.kg + " kg, " + r.ohm + " ohm");
            trace.reading();
            page.reading(r);
        }

        @Override
        public void note(String line) {
            trace.line("  " + line);
        }
    };

    private final ScaleDriver.Settings settings = new ScaleDriver.Settings() {
        @Override
        public boolean pounds() {
            return pounds;
        }

        @Override
        public ScaleClock clock() {
            return clock;
        }

        @Override
        public ScaleDriver.Person person() {
            return person;
        }
    };

    /** The scale said something: it has this long again, but no connection lasts for ever. */
    private void quietFrom() {
        long left = linkedAt + LONGEST_MS - clock.now();
        end(Math.min(QUIET_MS, Math.max(0, left)), left <= QUIET_MS ? "long enough" : "the scale went quiet");
    }

    private void end(long ms, String why) {
        if (cancelEnd != null) cancelEnd.run();
        cancelEnd = clock.later(ms, () -> {
            cancelEnd = null;
            if (!busy) return;
            trace.line(why);
            endAndGoOn();
        });
    }

    private void endAndGoOn() {
        boolean good = readings > 0;
        dropTimers();
        over();
        if (!good) {
            again();
            return;
        }
        // Somebody else may step on next.
        inVain = 0;
        hardUntil = clock.now() + HARD_MS;
        at("waiting");
        next(AFTER_READING_MS, this::scan);
    }

    private void over() {
        ScaleDriver was = driver;
        busy = false;
        driver = null;
        radio.disconnect();
        if (was != null && linkedAt != 0) was.disconnected();
        linkedAt = 0;
        trace.connectionOver();
        page.gone();
    }

    /** It brought nothing. A while later once more, and later still after that. */
    private void again() {
        long wait = AGAIN_MS[Math.min(inVain, AGAIN_MS.length - 1)];
        inVain++;
        at(wanted == Wanted.FIND ? "searching" : "waiting");
        next(wait, this::scan);
    }

    /* ---- small things ---- */

    private void next(long ms, Runnable work) {
        if (cancelNext != null) cancelNext.run();
        cancelNext = clock.later(ms, () -> {
            cancelNext = null;
            work.run();
        });
    }

    private void dropTimers() {
        if (cancelNext != null) cancelNext.run();
        if (cancelEnd != null) cancelEnd.run();
        cancelNext = cancelEnd = null;
    }

    private void at(String now) {
        if (where.equals(now)) return;
        where = now;
        page.changed();
    }

    /** Only the end of the address: the rest says nothing more about what went wrong. */
    private static String described(ScaleRadio.Found f) {
        StringBuilder out = new StringBuilder("\"" + f.name + "\" ..");
        out.append(f.address.length() > 5 ? f.address.substring(f.address.length() - 5) : f.address);
        out.append(", signal ").append(f.rssi).append(", services");
        for (UUID id : f.services) out.append(' ').append(shortId(id));
        if (!f.extra.isEmpty()) out.append(", ").append(f.extra);
        return out.toString();
    }
}
