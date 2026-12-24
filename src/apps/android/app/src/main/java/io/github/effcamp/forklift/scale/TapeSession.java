package io.github.effcamp.forklift.scale;

import static io.github.effcamp.forklift.scale.ScaleBytes.shortId;

import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

/**
 * The measuring tape during a round: looks for it, connects, and goes on looking when it fell asleep, which it does
 * after 10 to 45 seconds. No Android in it, like ScaleSession, and beside it rather than in it: that one is
 * built around one weigh-in of a person, this one around a button that is pressed every few seconds.
 *
 * It holds the scale back only while it runs (store/useScale.ts), so it ends by itself: after three minutes in which
 * the tape said nothing new, and when the app was away for more than two.
 */
final class TapeSession implements ScaleRadio.Listener {
    static final UUID SERVICE = UUID.fromString("0783b03e-8535-b5a0-7140-a304d2495cb7");
    static final UUID NOTIFY = UUID.fromString("0783b03e-8535-b5a0-7140-a304d2495cb8");
    /** What the maker's data of these tapes begins with. The scales have another number after the maker's. */
    private static final String MAKER = "maker 1a10: 00 08";

    /** Two less than the scale may: when a round ends, the scale can look at once, and once more. */
    static final int SCANS = ScanStarts.MOST - 2;
    /** Somebody is waiting for it: right after the start it may take one of those two. */
    static final int FIRST_SCANS = ScanStarts.MOST - 1;
    static final long IDLE_MS = 3 * 60_000;
    static final long AWAY_MS = 2 * 60_000;
    static final long BEFORE_CONNECT_MS = 200;
    static final long LINK_MS = 10_000;
    static final long QUIET_MS = 30_000;
    /** After a connection that brought something, then between attempts that did not. */
    static final long[] AGAIN_MS = { 300, 1_000, 2_000, 5_000 };
    private static final int STRANGE = 5;

    interface Listener {
        /** Something about where() or trouble() changed. */
        void changed();
        void live(double cm, boolean around);
        void press(double cm, boolean around, boolean sure);
        /** It ended by itself. */
        void over();
    }

    private final ScaleRadio radio;
    private final ScaleClock clock;
    private final Listener page;
    private final ScanStarts starts;
    final TapeTrace trace;

    private boolean wanted;
    private boolean visible;
    private boolean allowed;
    private String where = "off";
    private String trouble = "";
    private long leftAt;
    /** The last time it said something new. */
    private long newAt;
    private double lastCm = -1;
    private boolean lastAround;

    private boolean scanning;
    /** It has not looked yet since the start. */
    private boolean first;
    private Runnable cancelNext;
    private Runnable cancelEnd;
    private Runnable cancelIdle;
    private int inVain;
    /** Calls itself a tape and is none. */
    private final Set<String> others = new HashSet<>();
    private final Set<String> told = new HashSet<>();
    private final Set<String> around = new HashSet<>();

    /** While connecting and connected. */
    private boolean busy;
    private boolean linked;
    /** The tape that was found last. */
    private String address;
    /** It was called once without looking for it first. */
    private boolean called;
    private TapeReader reader;
    private int understood;
    private int strange;

    TapeSession(ScaleRadio radio, ScaleClock clock, ScanStarts starts, Listener page) {
        this.radio = radio;
        this.clock = clock;
        this.starts = starts;
        this.page = page;
        trace = new TapeTrace(clock);
        radio.setListener(this);
    }

    /* ---- what the page and the phone say ---- */

    void start() {
        quit();
        trace.line("the tape is on");
        wanted = true;
        where = "off";
        address = null;
        inVain = 0;
        first = true;
        trouble = "";
        others.clear();
        told.clear();
        around.clear();
        go();
    }

    void stop() {
        if (wanted) trace.line("the tape is off");
        quit();
        wanted = false;
        where = "off";
    }

    void visible(boolean now) {
        if (visible == now) return;
        visible = now;
        if (!now) leftAt = clock.now();
        else {
            inVain = 0;
            // The app was closed half way and is opened again for something else.
            if (wanted && clock.now() - leftAt > AWAY_MS) {
                giveUp("away for too long");
                return;
            }
        }
        go();
    }

    void allowed(boolean now) {
        allowed = now;
        go();
    }

    void bluetoothChanged() {
        go();
    }

    /** off, blocked, bluetooth, away, looking, connecting or connected. */
    String where() {
        return where;
    }

    /** "", or what is odd: "other", a device with this name that is no tape we know, or "unknown", messages we cannot read. */
    String trouble() {
        return trouble;
    }

    boolean wanted() {
        return wanted;
    }

    /* ---- the next step ---- */

    private void go() {
        if (!wanted) return;
        String why = !allowed ? "blocked" : !radio.on() ? "bluetooth" : !visible ? "away" : null;
        if (why != null) {
            quit();
            at(why);
            return;
        }
        if (cancelIdle == null) {
            newAt = clock.now();
            watchIdle();
        }
        if (busy || scanning || cancelNext != null) return;
        scan();
    }

    private void watchIdle() {
        cancelIdle = clock.later(Math.max(1, newAt + IDLE_MS - clock.now()), () -> {
            cancelIdle = null;
            if (clock.now() - newAt >= IDLE_MS) giveUp("nothing new for three minutes");
            else watchIdle();
        });
    }

    private void giveUp(String why) {
        trace.line(why);
        stop();
        page.over();
    }

    private void scan() {
        long wait = starts.wait(first ? FIRST_SCANS : SCANS);
        if (wait > 0) next(wait, this::scan);
        else {
            starts.add();
            first = false;
            scanning = true;
            trace.line("looking");
            radio.scan(null, true);
        }
        at("looking");
    }

    /**
     * Calls the tape we know, without looking first: that costs none of Android's few starts, and when it is asleep it
     * answers as soon as it wakes. If it doesn't in time, it is looked for.
     */
    private void call() {
        called = true;
        trace.line("calling it");
        connect(0);
        at("looking");
    }

    private void connect(long in) {
        busy = true;
        linked = false;
        understood = strange = 0;
        reader = new TapeReader(clock, heard);
        end(in + LINK_MS, "no connection in time");
        String to = address;
        next(in, () -> radio.connect(to));
    }

    private void stopScan() {
        if (!scanning) return;
        scanning = false;
        radio.stopScan();
        if (!around.isEmpty()) trace.line("other devices around: " + around.size());
        around.clear();
    }

    /** Ends whatever goes on, without a word from the radio afterwards. */
    private void quit() {
        if (cancelIdle != null) cancelIdle.run();
        cancelIdle = null;
        dropTimers();
        stopScan();
        if (busy) {
            trace.line("we ended it");
            over();
        }
    }

    /* ---- what the radio says ---- */

    static boolean mayBe(ScaleRadio.Found f) {
        return f.name.toLowerCase(Locale.ROOT).matches("es[-_ ]?tape.*") || f.services.contains(SERVICE) || f.extra.contains(MAKER);
    }

    @Override
    public void seen(ScaleRadio.Found found) {
        if (busy || !scanning) return;
        if (!mayBe(found)) {
            around.add(found.address);
            // Should ours go by another name, the details say which.
            boolean near = found.extra.contains("maker 1a10") || found.name.toLowerCase(Locale.ROOT).matches(".*(tape|renpho|bmf).*");
            if (near && told.add(found.address)) trace.line("not taken for a tape: " + described(found, 2));
            return;
        }
        if (others.contains(found.address)) return;
        dropTimers();
        stopScan();
        address = found.address;
        called = false;
        connect(BEFORE_CONNECT_MS);
        trace.connection();
        trace.line("found " + described(found, 4));
        at("connecting");
    }

    @Override
    public void scanFailed(int code) {
        if (!scanning) return;
        trace.line("Android refused to look, code " + code);
        stopScan();
        again();
    }

    @Override
    public void linked(ScaleDriver.Link link) {
        if (!busy) return;
        if (!link.has(SERVICE, NOTIFY)) {
            trace.line("connected, but it is no tape we know: let go");
            others.add(address);
            address = null;
            trouble = "other";
            over();
            again();
            page.changed();
            return;
        }
        linked = true;
        trace.line("connected");
        quietFrom();
        link.listen(SERVICE, NOTIFY);
        at("connected");
    }

    @Override
    public void received(UUID characteristic, byte[] data) {
        if (!busy || !linked) return;
        if (!NOTIFY.equals(characteristic)) {
            trace.line("< " + shortId(characteristic) + "  " + ScaleBytes.hex(data));
            return;
        }
        trace.message(data);
        quietFrom();
        reader.received(data);
    }

    @Override
    public void unlinked(int status) {
        if (!busy) return;
        trace.line((linked ? "the tape ended it" : "no connection") + ", code " + status);
        endAndGoOn();
    }

    /** What the radio does. An error may name the device: any address stays out. */
    @Override
    public void note(String line) {
        trace.line(line.replaceAll("(?i)(?:[0-9a-f]{2}:){5}[0-9a-f]{2}", "(address)"));
    }

    private final TapeReader.Callbacks heard = new TapeReader.Callbacks() {
        @Override
        public void live(double cm, boolean around) {
            understood++;
            if (cm != lastCm || around != lastAround) newAt = clock.now();
            lastCm = cm;
            lastAround = around;
            if (!trouble.isEmpty()) {
                trouble = "";
                page.changed();
            }
            page.live(cm, around);
        }

        @Override
        public void press(double cm, boolean around, boolean sure) {
            newAt = clock.now();
            trace.line("the button at " + cm + " cm, " + (around ? "around" : "straight") + (sure ? "" : ", the first thing it said"));
            page.press(cm, around, sure);
        }

        @Override
        public void unknown(String what) {
            if (understood > 0 || ++strange < STRANGE || !trouble.isEmpty()) return;
            trouble = "unknown";
            page.changed();
        }
    };

    /* ---- one connection ---- */

    /** Some tapes are said to be silent while nothing moves, so silence only means to connect anew. */
    private void quietFrom() {
        end(QUIET_MS, "the tape went quiet");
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
        if (understood > 0) {
            inVain = 0;
            called = false;
        }
        over();
        again();
    }

    private void over() {
        dropTimers();
        busy = linked = false;
        reader = null;
        radio.disconnect();
    }

    private void again() {
        long wait = AGAIN_MS[Math.min(inVain, AGAIN_MS.length - 1)];
        inVain++;
        next(wait, address == null || called ? this::scan : this::call);
        at("looking");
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

    /** Without the address. The maker's data has it too, so only its first bytes are here. */
    private static String described(ScaleRadio.Found f, int bytes) {
        StringBuilder out = new StringBuilder("\"" + f.name + "\", signal ").append(f.rssi).append(", services");
        if (f.services.isEmpty()) out.append(" none");
        for (UUID id : f.services) out.append(' ').append(shortId(id));
        if (!f.extra.isEmpty()) out.append(", ").append(f.extra.replaceAll("(maker [0-9a-f]+: (?:[0-9a-f]{2} ?){1," + bytes + "})[0-9a-f ]*", "$1.."));
        return out.toString();
    }
}
