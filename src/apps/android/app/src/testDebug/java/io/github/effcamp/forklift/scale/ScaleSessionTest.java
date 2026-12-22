package io.github.effcamp.forklift.scale;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.junit.Test;

/** Whole weigh-ins with the debug build's pretend scale, on a clock the test turns. */
public class ScaleSessionTest {
    private static final ScaleDriver.Person MAN = new ScaleDriver.Person(true, 40, 180f);

    private final TestClock clock = new TestClock();
    private final FakeScaleRadio radio = new FakeScaleRadio(clock);
    private final List<String> heard = new ArrayList<>();
    private final List<Float> weights = new ArrayList<>();
    private int counted;
    private ScaleSession session;

    private final ScaleSession.Listener page = new ScaleSession.Listener() {
        @Override public void changed() { heard.add(session.where()); }
        @Override public void found(ScaleRadio.Found f, String kind) { heard.add("found " + f.name + " " + kind); }
        @Override public void searchOver() { heard.add("search over"); }
        @Override public void counting(float kg) { counted++; }
        @Override public void reading(ScaleReading r) { weights.add(r.kg); }
        @Override public void gone() { heard.add("gone"); }
    };

    private void open() {
        session = new ScaleSession(radio, clock, page);
        session.allowed(true);
        session.visible(true);
    }

    private void listen() {
        session.listen(FakeScaleRadio.ADDRESS, ScaleDrivers.QN, false, MAN);
    }

    private long scans() {
        return radio.asked.stream().filter(a -> a.startsWith("scan")).count();
    }

    /** Nothing is on the air and nothing will happen by itself, but for the scale falling asleep. */
    private void assertQuiet() {
        assertFalse("still scanning", radio.scanning);
        assertFalse("still connected", radio.connected);
        long before = radio.asked.size();
        clock.pass(60 * 60_000);
        assertEquals("something went on by itself", before, radio.asked.size());
        assertEquals(0, clock.waiting());
    }

    @Test
    public void nothingAtAllUntilItIsAskedFor() {
        open();
        clock.pass(60_000);
        assertTrue(radio.asked.isEmpty());
        assertEquals("off", session.where());
        assertEquals(0, clock.waiting());
    }

    @Test
    public void aWholeWeighIn() {
        open();
        listen();
        assertEquals("listening", session.where());
        clock.pass(10_000);
        radio.stepOn(81.4f, 520);
        clock.pass(10_000);
        assertTrue(counted > 3);
        assertEquals(Collections.singletonList(81.4f), weights);
        String details = session.trace.text();
        assertTrue(details, details.contains("weigh-in: 81.4 kg, 520.0 ohm"));
        assertTrue(details, details.contains("< fff1  12 0f 15"));
        assertTrue(details, details.contains("\"QN-Scale\" ..44:55"));
        assertFalse("not the whole address", details.contains("00:11"));
    }

    @Test
    public void twoPeopleOneAfterTheOther() {
        open();
        listen();
        radio.stepOn(81.4f, 520);
        clock.pass(9_000);
        radio.stepOn(62f, 480);
        clock.pass(9_000);
        assertEquals(Arrays.asList(81.4f, 62f), weights);
        // The scale sleeps, wakes up again later, and is found again.
        clock.pass(60_000);
        assertFalse(radio.connected);
        radio.stepOn(62.2f, 480);
        clock.pass(15_000);
        assertEquals(Arrays.asList(81.4f, 62f, 62.2f), weights);
    }

    @Test
    public void aScaleThatGoesAwayInTheMiddle() {
        open();
        listen();
        radio.stepOn(81.4f, 520);
        clock.pass(3_000);
        assertTrue(counted > 0);
        radio.goAway();
        assertTrue(weights.isEmpty());
        assertEquals("gone", heard.get(heard.size() - 2));
        assertEquals("waiting", session.where());
        assertTrue(session.trace.text().contains("the scale ended it, code 8"));
        radio.stepOn(81.4f, 520);
        clock.pass(15_000);
        assertEquals(1, weights.size());
    }

    @Test
    public void whatTheScaleStillHoldsIsNotASecondWeighIn() {
        open();
        listen();
        radio.stepOn(80f, 500);
        clock.pass(9_000);
        radio.goAway();
        clock.pass(5_000);
        // Connected again, it repeats its final weight without having counted.
        session.seen(found());
        clock.pass(1_000);
        session.linked(silentLink());
        session.received(QnScale.NOTIFY_2, QnScale.sealed(new byte[] { 0x10, 0x0B, 0x15, 0x1F, 0x40, 1, 1, (byte) 0xF4, 1, (byte) 0xF4, 0 }));
        assertEquals(1, weights.size());
        // The details still have the connection with the weigh-in, beside this one.
        assertTrue(session.trace.text().contains("The last connection with a weigh-in"));
        // Another weight is somebody else.
        session.received(QnScale.NOTIFY_2, QnScale.sealed(new byte[] { 0x10, 0x0B, 0x15, 0x17, 0x70, 1, 1, (byte) 0xF4, 1, (byte) 0xF4, 0 }));
        assertEquals(Arrays.asList(80f, 60f), weights);
    }

    private static ScaleRadio.Found found() {
        return new ScaleRadio.Found(FakeScaleRadio.ADDRESS, "QN-Scale", Collections.singletonList(QnScale.SERVICE_2), -60, "");
    }

    private static ScaleDriver.Link silentLink() {
        return new ScaleDriver.Link() {
            @Override public boolean has(java.util.UUID s, java.util.UUID c) { return false; }
            @Override public void listen(java.util.UUID s, java.util.UUID c) { }
            @Override public void read(java.util.UUID s, java.util.UUID c) { }
            @Override public void write(java.util.UUID s, java.util.UUID c, byte[] d) { }
        };
    }

    @Test
    public void leavingTheAppEndsEverythingAndComingBackStartsAgain() {
        open();
        listen();
        session.visible(false);
        assertEquals("away", session.where());
        assertQuiet();
        session.visible(true);
        radio.stepOn(80f, 500);
        clock.pass(3_000);
        assertTrue(radio.connected);
        session.visible(false); // in the middle of it
        clock.pass(60_000);
        assertTrue(weights.isEmpty());
        assertQuiet();
    }

    @Test
    public void stoppingEndsEverythingAtEveryMoment() {
        for (int ms = 0; ms < 12_000; ms += 150) {
            TestClock time = new TestClock();
            FakeScaleRadio scale = new FakeScaleRadio(time);
            int[] after = { 0 };
            boolean[] stopped = { false };
            ScaleSession s = new ScaleSession(scale, time, new ScaleSession.Listener() {
                @Override public void changed() { }
                @Override public void found(ScaleRadio.Found f, String kind) { after[0] += stopped[0] ? 1 : 0; }
                @Override public void searchOver() { after[0] += stopped[0] ? 1 : 0; }
                @Override public void counting(float kg) { after[0] += stopped[0] ? 1 : 0; }
                @Override public void reading(ScaleReading r) { after[0] += stopped[0] ? 1 : 0; }
                @Override public void gone() { after[0] += stopped[0] ? 1 : 0; }
            });
            s.allowed(true);
            s.visible(true);
            s.listen(FakeScaleRadio.ADDRESS, ScaleDrivers.QN, false, MAN);
            scale.stepOn(80f, 500);
            time.pass(ms);
            s.stop();
            stopped[0] = true;
            int asked = scale.asked.size();
            time.pass(10 * 60_000);
            assertFalse("scanning after " + ms, scale.scanning);
            assertFalse("connected after " + ms, scale.connected);
            assertEquals("went on after " + ms, asked, scale.asked.size());
            assertEquals("told something after " + ms, 0, after[0]);
            assertEquals("a timer left after " + ms, 0, time.waiting());
        }
    }

    @Test
    public void withoutThePermissionOrBluetoothNothingIsTried() {
        session = new ScaleSession(radio, clock, page);
        session.visible(true);
        listen();
        assertEquals("blocked", session.where());
        assertTrue(radio.asked.isEmpty());
        session.allowed(true);
        assertEquals("listening", session.where());
        radio.setOn(false);
        session.bluetoothChanged();
        assertEquals("bluetooth", session.where());
        assertQuiet();
        radio.setOn(true);
        session.bluetoothChanged();
        assertEquals("listening", session.where());
        session.allowed(false); // taken away in the phone's settings
        assertEquals("blocked", session.where());
        assertQuiet();
    }

    @Test
    public void bluetoothGoesOffDuringAWeighIn() {
        open();
        listen();
        radio.stepOn(80f, 500);
        clock.pass(3_000);
        radio.setOn(false);
        session.bluetoothChanged();
        assertEquals("bluetooth", session.where());
        clock.pass(60_000);
        assertQuiet();
    }

    @Test
    public void howHardItListens() {
        open();
        listen();
        assertEquals("scan " + FakeScaleRadio.ADDRESS + " hard", radio.asked.get(0));
        clock.pass(ScaleSession.HARD_MS - 1);
        assertEquals(1, scans());
        clock.pass(2);
        assertEquals("scan " + FakeScaleRadio.ADDRESS, radio.asked.get(radio.asked.size() - 1));
        // Renewed before Android's ten minutes, each time after ending the one before.
        clock.pass(60 * 60_000);
        assertTrue(scans() >= 8 && scans() <= 9);
        assertEquals(scans() - 1, radio.asked.stream().filter("stop scan"::equals).count());
    }

    @Test
    public void neverMoreScansThanAndroidAllows() {
        open();
        listen();
        for (int i = 0; i < 40; i++) {
            session.visible(false);
            clock.pass(200);
            session.visible(true);
            clock.pass(200);
        }
        assertEquals(ScaleSession.SCANS, scans());
        assertEquals("listening", session.where());
        assertFalse(radio.scanning);
        clock.pass(ScaleSession.SCANS_IN_MS);
        assertTrue("and it goes on by itself", radio.scanning);
    }

    @Test
    public void aRefusedScanIsTriedAgainLaterAndLater() {
        open();
        listen();
        for (int i = 0; i < 8; i++) {
            session.scanFailed(2);
            assertFalse(radio.scanning);
            assertEquals("waiting", session.where());
            clock.pass(30_000 + ScaleSession.SCANS_IN_MS);
            assertTrue(radio.scanning);
        }
    }

    @Test
    public void aConnectionThatNeverComesIsGivenUp() {
        open();
        listen();
        session.seen(found());
        clock.pass(650);
        assertEquals("connecting", session.where());
        clock.pass(ScaleSession.LINK_MS);
        assertEquals("waiting", session.where());
        assertTrue(radio.asked.contains("disconnect"));
        clock.pass(2_000);
        assertEquals("listening", session.where());
        assertTrue(session.trace.text().contains("no connection in time"));
    }

    @Test
    public void aSilentScaleAndAnEndlessOneAreLetGo() {
        open();
        listen();
        session.seen(found());
        clock.pass(700);
        session.linked(silentLink());
        clock.pass(ScaleSession.QUIET_MS - 1);
        assertEquals("connected", session.where());
        clock.pass(1);
        assertEquals("waiting", session.where());

        clock.pass(2_000);
        session.seen(found());
        clock.pass(700);
        session.linked(silentLink());
        byte[] moving = { 0x10, 0x0B, 0x15, 0x1F, 0x40, 0, 0, 0, 0, 0, 0 };
        for (int i = 0; i < 4 * 60; i++) {
            session.received(QnScale.NOTIFY_2, moving);
            clock.pass(1_000);
        }
        assertEquals("connected", session.where());
        for (int i = 0; i < 90; i++) {
            session.received(QnScale.NOTIFY_2, moving);
            clock.pass(1_000);
        }
        assertFalse("connected".equals(session.where()));
        assertTrue(session.trace.text().contains("more lines)") || session.trace.text().contains("long enough"));
    }

    @Test
    public void theSearchFindsEachScaleOnceAndEnds() {
        open();
        session.find();
        assertEquals("searching", session.where());
        assertEquals("scan any hard", radio.asked.get(0));
        clock.pass(5_000);
        assertTrue(heard.stream().noneMatch(h -> h.startsWith("found")));
        radio.stepOn(80f, 500);
        clock.pass(5_000);
        assertEquals(1, heard.stream().filter("found QN-Scale qn"::equals).count());
        assertTrue("it only looks", radio.asked.stream().noneMatch(a -> a.startsWith("connect")));
        session.seen(new ScaleRadio.Found("AA:BB:CC:DD:EE:FF", "Headphones", Collections.emptyList(), -40, ""));
        assertEquals(1, heard.stream().filter(h -> h.startsWith("found")).count());
        clock.pass(ScaleSession.FIND_MS);
        assertEquals(1, heard.stream().filter("search over"::equals).count());
        assertEquals("off", session.where());
        assertQuiet();
    }

    @Test
    public void leavingTheAppEndsTheSearch() {
        open();
        session.find();
        session.visible(false);
        assertEquals("away", session.where());
        assertFalse("it did not find out that there is none", heard.contains("search over"));
        assertQuiet();
        session.visible(true);
        assertEquals("off", session.where());
        assertQuiet();
    }

    @Test
    public void aSearchCutShortByBluetoothDoesNotComeBackByItself() {
        open();
        session.find();
        clock.pass(5_000);
        radio.setOn(false);
        session.bluetoothChanged();
        assertEquals("bluetooth", session.where());
        radio.setOn(true);
        session.bluetoothChanged();
        assertEquals("off", session.where());
        assertQuiet();
    }

    @Test
    public void choosingTheScaleGoesFromTheSearchToListening() {
        open();
        session.find();
        radio.stepOn(80f, 500);
        clock.pass(1_000);
        listen();
        clock.pass(10_000);
        assertEquals(Collections.singletonList(80f), weights);
        assertFalse(heard.contains("search over"));
    }

    @Test
    public void askedAgainForTheSameScaleItGoesOn() {
        open();
        listen();
        radio.stepOn(80f, 500);
        clock.pass(3_000);
        session.listen(FakeScaleRadio.ADDRESS, ScaleDrivers.QN, true, null);
        assertTrue(radio.connected);
        clock.pass(8_000);
        assertEquals(1, weights.size());
    }

    @Test
    public void anotherUnitForItsDisplayIsSentWithTheNextConnection() {
        open();
        listen();
        radio.stepOn(80f, 500);
        clock.pass(10_000);
        assertTrue(radio.asked.contains("> 13 09 15 01 10 00 00 00 42"));
        session.listen(FakeScaleRadio.ADDRESS, ScaleDrivers.QN, true, MAN);
        radio.goAway();
        clock.pass(60_000);
        assertFalse(radio.asked.contains("> 13 09 15 02 10 00 00 00 43"));
        radio.stepOn(80f, 500);
        clock.pass(10_000);
        assertTrue(radio.asked.contains("> 13 09 15 02 10 00 00 00 43"));
        assertEquals("kg either way", Arrays.asList(80f, 80f), weights);
    }

    @Test
    public void theDetailsHaveAnEnd() {
        ScaleTrace trace = new ScaleTrace(clock);
        for (int i = 0; i < 100; i++) trace.line("before " + i);
        trace.connection();
        for (int i = 0; i < 2_000; i++) trace.line("line " + i);
        trace.connectionOver();
        String text = trace.text();
        assertTrue(text.split("\n").length <= ScaleTrace.MAX_LINES + 2);
        assertTrue(text.contains("more lines)"));
        assertFalse(text.contains("before 0\n"));
        assertTrue(text.contains("before 99\n"));
        trace.clear();
        assertEquals("", trace.text());
    }
}
