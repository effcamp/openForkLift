/*
 * openScale
 * Copyright (C) 2026 openScale contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 *
 * Changed for ForkLift on 2026-12-22: the cases of QNHandlerProtocolTest.kt and QNHandlerMatchTest.kt
 * of openScale's commit 9ac4be8 that fit QnScale, with their recorded frames, as a Java test. The ones
 * from "half messages" on are ForkLift's own.
 */
package io.github.effcamp.forklift.scale;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import org.junit.Test;

public class QnScaleTest {
    private static final ScaleDriver.Person MAN = new ScaleDriver.Person(true, 56, 181f);

    private final TestClock clock = new TestClock();
    private final List<UUID> there = new ArrayList<>(Arrays.asList(QnScale.NOTIFY_2, QnScale.WRITE_2));
    private final List<String> written = new ArrayList<>();
    private final List<Float> counting = new ArrayList<>();
    private final List<ScaleReading> readings = new ArrayList<>();
    private boolean pounds;
    private ScaleDriver.Person who;
    private QnScale scale;

    private void connect(ScaleDriver.Person person) {
        who = person;
        scale = new QnScale();
        scale.connected(new ScaleDriver.Link() {
            @Override public boolean has(UUID service, UUID c) { return there.contains(c); }
            @Override public void listen(UUID service, UUID c) { }
            @Override public void read(UUID service, UUID c) { }
            @Override public void write(UUID service, UUID c, byte[] data) { written.add(ScaleBytes.hex(data)); }
        }, new ScaleDriver.Callbacks() {
            @Override public void counting(float kg) { counting.add(kg); }
            @Override public void reading(ScaleReading r) { readings.add(r); }
            @Override public void note(String line) { }
        }, new ScaleDriver.Settings() {
            @Override public boolean pounds() { return pounds; }
            @Override public ScaleClock clock() { return clock; }
            @Override public ScaleDriver.Person person() { return who; }
        });
    }

    private void says(int... bytes) {
        byte[] data = new byte[bytes.length];
        for (int i = 0; i < bytes.length; i++) data[i] = (byte) bytes[i];
        scale.received(QnScale.NOTIFY_2, data);
    }

    /** 0x12 in its short form: byte 10 is 1 when the weight is in 1/100 kg. */
    private void about(int protocol, int flag) {
        says(0x12, 15, protocol, 0, 0, 0, 0, 0, 0, 0, flag, 0, 0, 0, 0);
    }

    /** 0x10 in the first layout. */
    private void weight(int protocol, double kg, boolean done, int ohm) {
        int raw = (int) Math.round(kg * 100);
        says(0x10, 0x0A, protocol, raw >> 8, raw & 0xFF, done ? 1 : 0, ohm >> 8, ohm & 0xFF, ohm >> 8, ohm & 0xFF);
    }

    private static ScaleRadio.Found device(String name, int... services) {
        List<UUID> ids = new ArrayList<>();
        for (int s : services) ids.add(ScaleBytes.uuid16(s));
        return new ScaleRadio.Found("00:11:22:33:44:55", name, ids, -50, "");
    }

    /* ---- which devices ---- */

    @Test
    public void recognisesTheScale() {
        assertTrue(QnScale.recognises(device("QN-Scale", 0xFFF0)));
        assertTrue(QnScale.recognises(device("QN-Scale", 0xFFE0)));
        assertTrue(QnScale.recognises(device("Fit Plus", 0xFFE0)));
        assertTrue(QnScale.recognises(device("Another name", 0xAE00, 0xFFF0)));
        assertFalse(QnScale.recognises(device("Another name", 0xFFF0)));
        assertFalse(QnScale.recognises(device("Fit Plus", 0xAE00)));
        assertFalse(QnScale.recognises(device("QN-Scale")));
        assertFalse("a protocol of its own, not ported", QnScale.recognises(device("Renpho-Scale", 0xFFF0)));
        assertFalse(QnScale.recognises(device("Renpho-Scale", 0xAE00, 0xFFF0)));
    }

    /* ---- what it is told ---- */

    @Test
    public void nothingIsSentBeforeTheScaleSaysWhatItIs() {
        connect(MAN);
        assertTrue(written.isEmpty());
        about(0x07, 1);
        assertEquals("13 09 07 01 10 00 00 00 34", written.get(0));
        assertEquals(2, written.size());
        assertTrue(written.get(1).startsWith("02 "));
        about(0x07, 1);
        assertEquals("only once", 2, written.size());
    }

    @Test
    public void theScaleShowsPoundsWhenItsOwnSettingSaysSo() {
        pounds = true;
        connect(MAN);
        about(0xFF, 1);
        assertEquals("13 09 ff 02 10 00 00 00 2d", written.get(0));
    }

    @Test
    public void theHandshakeAsOpenScaleDoesIt() {
        clock.unix = QnScale.EPOCH + 0x01020304 - 1; // the clock stands at one second
        connect(MAN);
        about(0x15, 1);
        written.clear();
        says(0x14, 0x05, 0x15, 0, 0);
        assertEquals(Arrays.asList("20 08 15 04 03 02 01 47"), written);
        written.clear();
        says(0x21, 0x05, 0x15, 0, 0);
        assertEquals(Arrays.asList(
                "a0 0d 04 fe 00 00 00 00 00 00 00 00 af",
                "a0 0d 02 01 00 08 00 21 06 b8 04 02 9d",
                "22 06 15 00 03 40"), written);
    }

    @Test
    public void theOtherLayoutIsWrittenToItsOwnCharacteristics() {
        there.clear();
        there.addAll(Arrays.asList(QnScale.NOTIFY_1, QnScale.CONFIG_1, QnScale.TIME_1));
        connect(MAN);
        scale.received(QnScale.NOTIFY_1, new byte[] { 0x12, 15, 7, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0 });
        assertEquals(2, written.size());
    }

    /* ---- the weight ---- */

    @Test
    public void aFinalWeightWithItsResistance() {
        connect(MAN);
        about(0x07, 1);
        weight(0x07, 71.68, true, 500); // the low byte is 0, which another layout uses for "still moving"
        ScaleReading r = readings.get(0);
        assertEquals(71.68f, r.kg, 1e-3f);
        assertEquals(500f, r.ohm, 0f);
        for (String w : written) assertFalse("only the 0xFF scales are told", w.startsWith("1f"));
        // openScale's calibration: 0.3 x (500 - 400) = 30
        TrisaBody b = new TrisaBody(true, 56, 181f);
        assertEquals(b.fatPercent(r.kg, 30f), r.body.fatPercent, 1e-4f);
        assertEquals(b.waterPercent(r.kg, 30f), r.body.waterPercent, 1e-4f);
        assertEquals(b.musclePercent(r.kg, 30f), r.body.musclePercent, 1e-4f);
        assertEquals(b.boneKg(r.kg, 30f), r.body.boneKg, 1e-4f);
        assertEquals(71.68f * (1 - r.body.fatPercent / 100f), r.body.leanKg, 1e-3f);
        assertEquals(71.68f / (1.81f * 1.81f), r.body.bmi, 1e-3f);
        assertEquals(10 * 71.68f + 6.25f * 181 - 5 * 56 + 5, r.body.restingKcal, 1e-2f);
    }

    @Test
    public void aLowResistanceCountsAsThree() {
        connect(MAN);
        weight(0x07, 70, true, 405);
        assertEquals(new TrisaBody(true, 56, 181f).fatPercent(70f, 3f), readings.get(0).body.fatPercent, 1e-4f);
    }

    @Test
    public void withoutAResistanceOnlyWhatTheWeightSays() {
        // openScale's recorded weight-only frame of an ES-CS20M (weight made up)
        connect(MAN);
        about(0xFF, 0);
        says(0x10, 0x0E, 0xFF, 0x01, 0x02, 0x1B, 0x58, 0, 0, 0, 0, 0, 0, 0x93);
        ScaleReading r = readings.get(0);
        assertEquals(700f, 7000 / 10f, 0f);
        assertEquals("over 250 it has to be tenths", 70f, r.kg, 1e-3f);
        assertEquals(0f, r.ohm, 0f);
        assertTrue(Float.isNaN(r.body.fatPercent) && Float.isNaN(r.body.waterPercent) && Float.isNaN(r.body.musclePercent));
        assertTrue(Float.isNaN(r.body.boneKg) && Float.isNaN(r.body.leanKg));
        assertEquals(70f / (1.81f * 1.81f), r.body.bmi, 1e-3f);
        assertTrue(written.contains("1f 05 ff 10 33"));
    }

    @Test
    public void withoutAProfileOnlyTheWeight() {
        connect(null);
        weight(0x07, 70, true, 500);
        assertEquals(500f, readings.get(0).ohm, 0f);
        assertNull(readings.get(0).body);
    }

    @Test
    public void aRecordedWeighInOfAFitPlus() {
        // openScale's capture of the maker's own app with a real scale (its address replaced).
        connect(MAN);
        says(0x12, 0x12, 0xFF, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x13, 0x07, 0x10, 0x00, 0x01, 0x05, 0x9F, 0x32, 0x89);
        says(0x10, 0x0F, 0xFF, 0xFE, 0x00, 0x21, 0x57, 0, 0, 0, 0, 0, 0, 0, 0x94);
        says(0x10, 0x0F, 0xFF, 0xFE, 0x01, 0x21, 0x57, 0, 0, 0, 0, 0, 0, 0, 0x95);
        assertTrue("state 1 has no resistance yet", readings.isEmpty());
        assertEquals(85.35f, counting.get(0), 1e-3f);
        says(0x10, 0x0F, 0xFF, 0xFE, 0x02, 0x21, 0x57, 0x10, 0xFE, 0x10, 0xFC, 0x00, 0xAC, 0x00, 0x5C);
        assertEquals(1, readings.size());
        assertEquals(85.35f, readings.get(0).kg, 1e-3f);
        assertEquals(435f, readings.get(0).ohm, 1e-3f);
        assertTrue(written.contains("1f 05 ff 10 33"));
    }

    @Test
    public void stateOneIsFinalOnTheOlderScales() {
        connect(MAN);
        about(0x07, 0);
        says(0x10, 0x0E, 0x07, 0xFE, 0x01, 0x21, 0x57, 0, 0, 0, 0, 0, 0, 0);
        assertEquals(1, readings.size());
        // And when the resistance comes after it, the weigh-in is told again with it.
        says(0x10, 0x0E, 0x07, 0xFE, 0x02, 0x21, 0x57, 0x01, 0xF4, 0x01, 0xF4, 0, 0, 0);
        assertEquals(2, readings.size());
        assertEquals(500f, readings.get(1).ohm, 0f);
        says(0x10, 0x0E, 0x07, 0xFE, 0x02, 0x21, 0x57, 0x01, 0xF4, 0x01, 0xF4, 0, 0, 0);
        assertEquals(2, readings.size());
    }

    /* ---- a weigh-in from before the connection ---- */

    private void stored(double kg, long secondsAgo) {
        int raw = (int) Math.round(kg * 100);
        long at = clock.unixSeconds() - QnScale.EPOCH - secondsAgo;
        says(0x23, 0x11, 0x15, 1, 1, 0, (int) at & 0xFF, (int) (at >> 8) & 0xFF, (int) (at >> 16) & 0xFF, (int) (at >> 24) & 0xFF,
                raw >> 8, raw & 0xFF, 0, 0xF4, 0x01, 0xF2, 0x01);
    }

    @Test
    public void aStoredWeighInOfAMomentAgoCounts() {
        connect(MAN);
        stored(70, 30);
        assertEquals(70f, readings.get(0).kg, 1e-3f);
        assertEquals(500f, readings.get(0).ohm, 0f);
        stored(70, 30);
        assertEquals(1, readings.size());
    }

    @Test
    public void theOneBeforeDoesNotCountWhileSomebodyIsOnTheScale() {
        connect(MAN);
        weight(0x15, 40, false, 0);
        stored(80, 30);
        assertTrue(readings.isEmpty());
        assertEquals("and it is not asked for again", 0, clock.waiting());
        weight(0x15, 62, true, 480);
        assertEquals(62f, readings.get(0).kg, 1e-3f);
    }

    @Test
    public void whoItIsMayBeKnownOnlyDuringTheConnection() {
        connect(null);
        weight(0x07, 40, false, 0);
        who = MAN;
        weight(0x07, 70, true, 500);
        assertFalse(Float.isNaN(readings.get(0).body.fatPercent));
    }

    @Test
    public void anOldOrEmptyOneIsAskedForAgainAndOnlyTenTimes() {
        connect(MAN);
        about(0x15, 1);
        says(0x21, 0x05, 0x15, 0, 0);
        for (int i = 0; i < 20; i++) {
            if (i % 2 == 0) stored(70, 3600);
            else says(0x23, 0x05, 0x15, 0, 0);
            clock.pass(5_000);
        }
        assertTrue(readings.isEmpty());
        assertEquals(10, written.stream().filter(w -> w.startsWith("22")).count());
        assertEquals(0, clock.waiting());
    }

    @Test
    public void nothingIsAskedAfterAWeighInOrTheEndOfTheConnection() {
        connect(MAN);
        says(0x23, 0x05, 0x15, 0, 0);
        assertEquals(1, clock.waiting());
        weight(0x15, 70, true, 500);
        assertEquals(0, clock.waiting());

        connect(MAN);
        says(0x23, 0x05, 0x15, 0, 0);
        scale.disconnected();
        assertEquals(0, clock.waiting());
        weight(0x15, 70, true, 500);
        assertEquals("nothing is heard after the end", 1, readings.size());
    }

    /* ---- half messages, and more than one person ---- */

    @Test
    public void halfAndUnknownMessagesDoNothing() {
        connect(MAN);
        about(0x07, 1);
        int before = written.size();
        byte[] whole = { 0x10, 0x0B, 0x07, 0x1B, 0x58, 0x01, 0x01, (byte) 0xF4, 0x01, (byte) 0xF4, 0x00 };
        for (int n = 0; n < 10; n++) scale.received(QnScale.NOTIFY_2, Arrays.copyOf(whole, n));
        says(0x12, 0x0F, 0x07);
        says(0x99, 0x04, 0x07, 0x00);
        says(0x00);
        assertTrue(readings.isEmpty());
        assertTrue(counting.isEmpty());
        assertEquals(before, written.size());
        scale.received(QnScale.NOTIFY_2, whole);
        assertEquals("and the next whole one counts", 1, readings.size());
    }

    @Test
    public void whatOtherCharacteristicsSayIsNoWeight() {
        connect(MAN);
        scale.received(QnScale.INDICATE_1, new byte[] { 0x10, 0x0A, 7, 0x1B, 0x58, 1, 1, 1, 1, 1 });
        scale.received(ScaleBytes.uuid16(0x2A00), "QN-Scale".getBytes());
        assertTrue(readings.isEmpty());
    }

    @Test
    public void theFinalWeightIsRepeatedButToldOnce() {
        connect(MAN);
        weight(0x07, 60, false, 0);
        for (int i = 0; i < 5; i++) weight(0x07, 80, true, 500);
        assertEquals(1, readings.size());
        assertEquals(1, counting.size());
    }

    @Test
    public void gettingOffIsNoNewWeighIn() {
        connect(MAN);
        weight(0x07, 80, true, 500);
        for (double kg : new double[] { 78, 60, 63, 30 }) weight(0x07, kg, false, 0);
        assertTrue(counting.isEmpty());
        weight(0x07, 0, true, 0);
        assertEquals(1, readings.size());
    }

    @Test
    public void theNextPersonIsWeighedToo() {
        connect(MAN);
        weight(0x07, 80, true, 500);
        // stepping on while the first got off without the scale saying so
        weight(0x07, 30, false, 0);
        weight(0x07, 58, false, 0);
        assertEquals(1, counting.size());
        weight(0x07, 62, true, 480);
        assertEquals(2, readings.size());
        assertEquals(62f, readings.get(1).kg, 1e-3f);
        // straight from one final weight to another
        weight(0x07, 80, true, 500);
        assertEquals(3, readings.size());
        // the same person again, after an empty scale
        weight(0x07, 0, false, 0);
        weight(0x07, 80, true, 500);
        assertEquals(4, readings.size());
    }
}
