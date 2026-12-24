package io.github.effcamp.forklift.scale;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.junit.Test;

/** A round with the debug build's pretend tape, on a clock the test turns. */
public class TapeSessionTest {
    private final TestClock clock = new TestClock();
    private final FakeTapeRadio radio = new FakeTapeRadio(clock);
    private final ScanStarts starts = new ScanStarts(clock);
    private final List<String> heard = new ArrayList<>();
    private final List<String> presses = new ArrayList<>();
    private String shown;
    private TapeSession session;

    private void open() {
        session = new TapeSession(radio, clock, starts, new TapeSession.Listener() {
            @Override public void changed() { heard.add(session.where() + (session.trouble().isEmpty() ? "" : " " + session.trouble())); }
            @Override public void live(double cm, boolean around) { shown = cm + (around ? " around" : " straight"); }
            @Override public void press(double cm, boolean around, boolean sure) {
                presses.add(cm + (around ? " around" : " straight") + (sure ? "" : " first"));
            }
            @Override public void over() { heard.add("over"); }
        });
        session.allowed(true);
        session.visible(true);
    }

    private void on(double cm) {
        open();
        session.start();
        radio.pull(cm);
        clock.pass(2_000);
        assertEquals("connected", session.where());
    }

    private void assertQuiet() {
        assertFalse("still scanning", radio.scanning);
        assertFalse("still connected", radio.connected);
        assertFalse(session.wanted());
    }

    private long scans() {
        return radio.asked.stream().filter("scan"::equals).count();
    }

    @Test
    public void nothingBeforeTheStartAndNothingIsEverWritten() {
        open();
        radio.pull(80);
        clock.pass(60_000);
        assertEquals(Collections.emptyList(), radio.asked);
        assertEquals("off", session.where());
        session.start();
        radio.pull(84.2);
        clock.pass(2_000);
        radio.press();
        clock.pass(2_000);
        assertEquals("84.2 around", shown);
        assertEquals(Collections.singletonList("84.2 around"), presses);
        assertEquals(Arrays.asList("looking", "connecting", "connected"), heard);
        assertFalse(radio.asked.contains("write"));
        session.stop();
        assertQuiet();
        clock.pass(20_000);
        assertEquals("nothing is left to happen", 0, clock.waiting());
    }

    @Test
    public void asleepAndAwakeAgainItConnectsByItself() {
        on(84.2);
        radio.press();
        clock.pass(1_000);
        for (int i = 0; i < 5; i++) {
            radio.sleep();
            // Now and then it sleeps longer than it is called for, and is looked for instead.
            clock.pass(i % 2 == 0 ? 5_000 : 15_000);
            assertEquals("looking", session.where());
            assertEquals(i % 2 == 1, radio.scanning);
            radio.pull(90 + i);
            clock.pass(1_500);
            assertEquals("connected", session.where());
            radio.press();
            clock.pass(1_000);
        }
        assertEquals(Arrays.asList("84.2 around", "90.0 around", "91.0 around", "92.0 around", "93.0 around", "94.0 around"), presses);
        assertFalse(heard.contains("over"));
        assertEquals("the first time, and after the two long ones", 3, scans());
    }

    @Test
    public void startedAgainItSaysAgainWhereItIs() {
        open();
        session.start();
        session.start();
        assertEquals(Arrays.asList("looking", "looking"), heard);
        session.stop();
        assertQuiet();
    }

    /** The page may be gone at any word, and then the tape is stopped from inside it. */
    @Test
    public void stoppedFromInsideAnyOfItsWordsNothingIsLeft() {
        for (String at : new String[] { "looking", "connecting", "connected", "live", "press" }) {
            FakeTapeRadio r = new FakeTapeRadio(clock);
            TapeSession[] s = new TapeSession[1];
            java.util.function.Consumer<String> stop = now -> { if (now.equals(at)) s[0].stop(); };
            s[0] = new TapeSession(r, clock, new ScanStarts(clock), new TapeSession.Listener() {
                @Override public void changed() { stop.accept(s[0].where()); }
                @Override public void live(double cm, boolean around) { stop.accept("live"); }
                @Override public void press(double cm, boolean around, boolean sure) { stop.accept("press"); }
                @Override public void over() { }
            });
            s[0].allowed(true);
            s[0].visible(true);
            s[0].start();
            r.pull(80);
            clock.pass(1_500);
            r.press();
            clock.pass(40_000);
            assertEquals(at, "off", s[0].where());
            assertFalse(at, r.scanning || r.connected);
            assertEquals(at + ": nothing is left to happen", 0, clock.waiting());
        }
    }

    @Test
    public void howItBeganStaysWhateverFollows() {
        on(80);
        for (int i = 0; i < 2_000; i++) radio.say("odd " + i % 7 + "\n");
        String text = session.trace.text();
        assertTrue(text, text.startsWith("== How the last connection began =="));
        assertTrue(text, text.contains("found \"ES-Tape\""));
        assertTrue(text, text.contains("service 0783b03e"));
        assertTrue(text, text.contains("< odd 6\\n"));
        assertTrue(text.split("\n").length < 700);
    }

    @Test
    public void aPressCutShortBySleepIsToldOnce() {
        on(84.2);
        radio.press();
        clock.pass(200);
        radio.sleep();
        radio.press(); // and wakes with the button still pressed
        clock.pass(3_000);
        assertEquals(Arrays.asList("84.2 around", "84.2 around first"), presses);
    }

    @Test
    public void onlyADeviceWithTheServiceIsATape() {
        radio.tape = false;
        open();
        session.start();
        radio.pull(80);
        clock.pass(5_000);
        assertEquals("other", session.trouble());
        assertEquals("looking", session.where());
        assertFalse(radio.asked.contains("listen"));
        assertEquals("asked once, and left alone", 1, radio.asked.stream().filter("connect"::equals).count());
        assertTrue(session.trace.text().contains("it is no tape we know"));
        assertTrue(session.trace.text().contains("service 180f"));
    }

    @Test
    public void theNameCanBeWrittenInMoreThanOneWay() {
        for (String name : new String[] { "ES-Tape", "ES_TAPE", "es tape 2" }) assertTrue(TapeSession.mayBe(found(name, "")));
        for (String name : new String[] { "QN-Scale", "Tape deck", "", "YES-Tape" }) assertFalse(TapeSession.mayBe(found(name, "")));
        assertTrue("no name, but the maker's data", TapeSession.mayBe(found(null, "maker 1a10: 00 08 00 0a")));
        assertFalse("the maker's scale", TapeSession.mayBe(found(null, "maker 1a10: 00 04 00 0a")));
    }

    private static ScaleRadio.Found found(String name, String extra) {
        return new ScaleRadio.Found("AA:BB:CC:DD:EE:FF", name, Collections.emptyList(), -40, extra);
    }

    @Test
    public void messagesNobodyKnowsAreKeptAndSaid() {
        on(80);
        radio.say("*08420;00000;0009SM\n");
        assertEquals("one odd one among good ones", "", session.trouble());
        assertEquals(Collections.emptyList(), presses);
        assertTrue(session.trace.text().contains("< *08420;00000;0009SM\\n   2a 30 38"));
        // and a tape that says nothing else
        session.stop();
        FakeTapeRadio other = new FakeTapeRadio(clock);
        TapeSession s = new TapeSession(other, clock, starts, new TapeSession.Listener() {
            @Override public void changed() { }
            @Override public void live(double cm, boolean around) { throw new AssertionError("no value"); }
            @Override public void press(double cm, boolean around, boolean sure) { throw new AssertionError("no value"); }
            @Override public void over() { }
        });
        s.allowed(true);
        s.visible(true);
        s.start();
        s.seen(found("ES-Tape", ""));
        s.linked(new ScaleDriver.Link() {
            @Override public boolean has(java.util.UUID service, java.util.UUID c) { return true; }
            @Override public void listen(java.util.UUID service, java.util.UUID c) { }
            @Override public void read(java.util.UUID service, java.util.UUID c) { }
            @Override public void write(java.util.UUID service, java.util.UUID c, byte[] data) { }
        });
        for (int i = 0; i < 5; i++) s.received(TapeSession.NOTIFY, new byte[] { 0x55, (byte) 0xAA, 1 });
        assertEquals("unknown", s.trouble());
        s.received(TapeSession.NOTIFY, "*08420;00000;0001PM\n".replace("0001PM", "0009PM").getBytes());
        assertEquals("unknown", s.trouble());
    }

    @Test
    public void theDetailsHaveTheMessagesAndNoAddress() {
        on(84.2);
        radio.press();
        clock.pass(1_000);
        session.note("java.lang.IllegalStateException: " + FakeTapeRadio.ADDRESS);
        session.seen(found("Renpho-Thing", "maker 1a10: 00 04 ff ee dd cc bb aa 01"));
        radio.sleep();
        session.seen(found("Renpho-Thing", ""));
        // Called in vain, and looked for after that.
        clock.pass(TapeSession.LINK_MS + 2_000);
        session.seen(found("Renpho-Thing", "maker 1a10: 00 04 ff ee dd cc bb aa 01"));
        session.seen(found("Somebody's TV", ""));
        radio.pull(50);
        clock.pass(2_000);
        session.linked(new ScaleDriver.Link() {
            @Override public boolean has(java.util.UUID service, java.util.UUID c) { return false; }
            @Override public void listen(java.util.UUID service, java.util.UUID c) { }
            @Override public void read(java.util.UUID service, java.util.UUID c) { }
            @Override public void write(java.util.UUID service, java.util.UUID c, byte[] data) { }
        });
        session.note("closed " + FakeTapeRadio.ADDRESS);
        String text = session.trace.text();
        assertTrue(text, text.contains("found \"ES-Tape\", signal -52, services none, maker 1a10: 00 08 00 0a .."));
        assertTrue(text, text.contains("  < *08420;00000;0001SM\\n  x3 until "));
        assertTrue(text, text.contains("the button at 84.2 cm, around"));
        assertTrue(text, text.contains("not taken for a tape: \"Renpho-Thing\""));
        assertTrue(text, text.contains("other devices around: 1"));
        assertTrue(text, text.contains("the tape ended it, code 8"));
        for (String no : new String[] { FakeTapeRadio.ADDRESS, "66 55 44", "ff ee", "AA:BB", "TV" }) assertFalse(no + " in\n" + text, text.contains(no));
        assertTrue("ten messages a second are not ten lines:\n" + text, text.split("\n").length < 30);
        session.trace.clear();
        assertEquals("", session.trace.text());
    }

    @Test
    public void itEndsByItselfWhenNothingNewComes() {
        on(80);
        radio.awakeMs = 60 * 60_000;
        radio.pull(80);
        clock.pass(TapeSession.IDLE_MS - 10_000);
        assertEquals("connected", session.where());
        radio.pull(70);
        clock.pass(TapeSession.IDLE_MS - 10_000);
        assertEquals("connected", session.where());
        clock.pass(20_000);
        assertEquals("over", heard.get(heard.size() - 1));
        assertQuiet();
    }

    @Test
    public void aSearchInVainEndsToo() {
        open();
        session.start();
        clock.pass(TapeSession.IDLE_MS);
        assertEquals(Arrays.asList("looking", "over"), heard);
        assertQuiet();
        assertEquals(0, clock.waiting());
    }

    @Test
    public void awayForAMomentItGoesOnAndForLongerItEnds() {
        on(80);
        session.visible(false);
        assertEquals("away", session.where());
        assertFalse(radio.connected);
        clock.pass(60_000);
        session.visible(true);
        assertEquals("looking", session.where());
        session.visible(false);
        clock.pass(TapeSession.AWAY_MS + 1);
        session.visible(true);
        assertEquals("over", heard.get(heard.size() - 1));
        assertQuiet();
    }

    @Test
    public void withoutPermissionOrBluetoothItWaitsForThem() {
        open();
        session.allowed(false);
        session.start();
        assertEquals("blocked", session.where());
        clock.pass(10 * 60_000);
        session.allowed(true);
        assertEquals("looking", session.where());
        radio.pull(80);
        clock.pass(2_000);
        radio.setOn(false);
        session.bluetoothChanged();
        assertEquals("bluetooth", session.where());
        assertFalse(radio.scanning || radio.connected);
        radio.setOn(true);
        session.bluetoothChanged();
        radio.pull(80);
        clock.pass(2_000);
        assertEquals("connected", session.where());
    }

    @Test
    public void refusedScansAndLostConnectionsAreTriedAgain() {
        open();
        session.start();
        session.scanFailed(2);
        assertEquals("looking", session.where());
        clock.pass(1_000);
        assertTrue(radio.scanning);
        radio.silent = true;
        radio.awakeMs = TapeSession.IDLE_MS;
        radio.pull(80);
        clock.pass(TapeSession.LINK_MS + 3_000);
        assertTrue(session.trace.text().contains("no connection in time"));
        assertTrue("called once more without a search", session.trace.text().contains("calling it"));
        clock.pass(60_000);
        assertEquals("looking and calling by turns", "looking", session.where().replace("connecting", "looking"));
        radio.silent = false;
        clock.pass(ScanStarts.IN_MS + 2 * TapeSession.LINK_MS);
        assertEquals("connected", session.where());
    }

    /** The scale has just looked, and the tape was switched off and on: nobody waits half a minute for that. */
    @Test
    public void switchedOnItLooksAtOnce() {
        open();
        starts.add();
        session.start();
        session.stop();
        session.start();
        assertTrue(radio.scanning);
        assertEquals("one is left for the scale", 0, starts.wait(ScanStarts.MOST));
    }

    /** Android's five starts are for the whole app: a tape that keeps going away leaves one for the scale. */
    @Test
    public void theScaleCanLookAtOnceAfterTheTape() {
        open();
        session.start();
        for (int i = 0; i < 20; i++) {
            radio.pull(80);
            clock.pass(700);
            radio.sleep();
            clock.pass(300);
        }
        assertTrue(scans() <= TapeSession.SCANS);
        session.stop();
        FakeScaleRadio scaleRadio = new FakeScaleRadio(clock);
        List<Float> weights = new ArrayList<>();
        ScaleSession scale = new ScaleSession(scaleRadio, clock, new ScaleSession.Listener() {
            @Override public void changed() { }
            @Override public void found(ScaleRadio.Found f, String kind) { }
            @Override public void searchOver() { }
            @Override public void counting(float kg) { }
            @Override public void reading(ScaleReading r) { weights.add(r.kg); }
            @Override public void gone() { }
        }, starts);
        scale.allowed(true);
        scale.visible(true);
        scale.listen(FakeScaleRadio.ADDRESS, ScaleDrivers.QN, false, null);
        assertTrue(scaleRadio.scanning);
        scaleRadio.stepOn(80f, 500);
        clock.pass(10_000);
        assertEquals(Collections.singletonList(80f), weights);
    }
}
