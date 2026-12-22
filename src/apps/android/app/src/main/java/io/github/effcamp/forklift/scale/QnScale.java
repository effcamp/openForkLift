/*
 * openScale
 * Copyright (C) 2025 olie.xdev <olie.xdeveloper@googlemail.com>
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
 * Changed for ForkLift on 2026-12-22: QNHandler.kt of openScale's commit 9ac4be8, rewritten in Java.
 *  - Left out: the scales that call themselves "Renpho-Scale" (their own body fat and scrambled
 *    resistance).
 *  - Added: the weight while it still moves; a second person on the same connection; a stored weigh-in
 *    does not count while somebody is on the scale; the resistance
 *    when it comes after a weight that had none; half messages are refused.
 *  - A weight of 5 kg or less is an empty scale. openScale divides it by ten.
 *  - What is sent to the scale, and the body values, are openScale's.
 */
package io.github.effcamp.forklift.scale;

import static io.github.effcamp.forklift.scale.ScaleBytes.hex;
import static io.github.effcamp.forklift.scale.ScaleBytes.shortId;
import static io.github.effcamp.forklift.scale.ScaleBytes.u16be;
import static io.github.effcamp.forklift.scale.ScaleBytes.u16le;
import static io.github.effcamp.forklift.scale.ScaleBytes.u32le;
import static io.github.effcamp.forklift.scale.ScaleBytes.u8;
import static io.github.effcamp.forklift.scale.ScaleBytes.uuid16;

import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.UUID;

/**
 * QN / Yolanda scales, sold as Renpho, FITINDEX and others: the ones that call themselves "QN-Scale".
 *
 * There are two layouts of the same protocol, on service FFE0 and on FFF0; the scale has one of them.
 * After the connection it says what it is (0x12), we answer with the unit and the time (0x13, 0x02),
 * it acknowledges (0x14, we send the time again as 0x20), asks who is there (0x21) and is asked for a
 * weigh-in it finished before we came (0x22, answered with 0x23). The weight comes as 0x10, over and
 * over: moving first, then final, with the resistance of the body.
 */
final class QnScale implements ScaleDriver {
    static final UUID SERVICE_1 = uuid16(0xFFE0);
    static final UUID NOTIFY_1 = uuid16(0xFFE1);
    static final UUID INDICATE_1 = uuid16(0xFFE2);
    static final UUID CONFIG_1 = uuid16(0xFFE3);
    static final UUID TIME_1 = uuid16(0xFFE4);
    static final UUID SERVICE_2 = uuid16(0xFFF0);
    static final UUID NOTIFY_2 = uuid16(0xFFF1);
    static final UUID WRITE_2 = uuid16(0xFFF2);
    /** A service only QN scales have, on some that go by another name. */
    static final UUID SERVICE_QN_ONLY = uuid16(0xAE00);

    /** What the scale's clock counts from. openScale's number, five hours after 2000 began in UTC. */
    static final long EPOCH = 946_702_800L;
    private static final int MAX_STORED_ASKS = 10;
    private static final long STORED_RETRY_MS = 5_000;
    private static final long MAX_STORED_AGE_S = 90;

    /** At or under this nobody stands on it. */
    private static final float EMPTY_KG = 5f;
    /** Rising by this much after a final weight: somebody else got on. */
    private static final float NEXT_KG = 10f;
    /** A final weight this far from the last one is another weigh-in, whatever came between. */
    private static final float SAME_KG = 0.5f;

    private Link link;
    private Callbacks tell;
    private Settings settings;
    private boolean connected;
    private long connectedAt;

    /** What the weight is divided by: 100, or 10 when the scale says so in 0x12. */
    private float factor = 100f;
    /** Byte 2 of the scale's own messages, which ours have to repeat. */
    private byte protocol = 0;
    private boolean configured;
    private int storedAsks;
    private Runnable cancelRetry;

    /** The last final weight of this connection; 0 before the first. */
    private float lastKg;
    private boolean lastHadOhm;
    /** The lowest weight seen since then. */
    private float lowestKg;
    /** Somebody was seen on it during this connection. */
    private boolean stoodOn;
    /** The next final weight is a new weigh-in. */
    private boolean armed = true;

    static boolean recognises(ScaleRadio.Found found) {
        String name = found.name.toLowerCase(Locale.ROOT);
        if (!found.services.contains(SERVICE_1) && !found.services.contains(SERVICE_2)) return false;
        if (name.contains("renpho-scale")) return false; // left out, see above
        return name.contains("qn-scale")
                || name.contains("seb-scale")
                || name.equals("fit plus")
                || found.services.contains(SERVICE_QN_ONLY);
    }

    @Override
    public void connected(Link link, Callbacks tell, Settings settings) {
        this.link = link;
        this.tell = tell;
        this.settings = settings;
        connected = true;
        connectedAt = settings.clock().unixSeconds() - EPOCH;

        // Its name, maker, model and versions: for the details.
        link.read(uuid16(0x1800), uuid16(0x2A00));
        link.read(uuid16(0x180A), uuid16(0x2A29));
        link.read(uuid16(0x180A), uuid16(0x2A24));
        link.read(uuid16(0x180A), uuid16(0x2A26));
        link.read(uuid16(0x180A), uuid16(0x2A28));

        if (link.has(SERVICE_1, NOTIFY_1)) link.listen(SERVICE_1, NOTIFY_1);
        if (link.has(SERVICE_1, INDICATE_1)) link.listen(SERVICE_1, INDICATE_1);
        if (link.has(SERVICE_2, NOTIFY_2)) link.listen(SERVICE_2, NOTIFY_2);
        // Nothing is sent yet: the scale says first which protocol it speaks (0x12).
    }

    @Override
    public void disconnected() {
        connected = false;
        dropRetry();
    }

    @Override
    public void received(UUID characteristic, byte[] data) {
        if (!connected) return;
        if (NOTIFY_1.equals(characteristic) || NOTIFY_2.equals(characteristic)) message(data);
        else if (!INDICATE_1.equals(characteristic)) {
            tell.note(shortId(characteristic) + " says \"" + new String(data, StandardCharsets.UTF_8).replaceAll("\\p{C}", "") + "\"");
        }
    }

    private void message(byte[] data) {
        if (data.length < 3) {
            tell.note("too short, ignored");
            return;
        }
        // The second byte is the message's own length. What is missing at the end may not matter, so each
        // message below says itself how much of it has to be there.
        if (data.length < u8(data[1])) tell.note("cut short: " + data.length + " of " + u8(data[1]) + " bytes");
        if (protocol == 0) protocol = data[2];
        switch (u8(data[0])) {
            case 0x10:
                weight(data);
                break;
            case 0x12:
                about(data);
                break;
            case 0x14:
                send(withTime(new byte[] { 0x20, 0x08, protocol, 0, 0, 0, 0, 0 }, 3));
                break;
            case 0x21:
                send(sealed(new byte[] { (byte) 0xA0, 0x0D, 0x04, (byte) 0xFE, 0, 0, 0, 0, 0, 0, 0, 0, 0 }));
                send(sealed(new byte[] { (byte) 0xA0, 0x0D, 0x02, 0x01, 0x00, 0x08, 0x00, 0x21, 0x06, (byte) 0xB8, 0x04, 0x02, 0 }));
                askForStored();
                break;
            case 0x23:
                stored(data);
                break;
            case 0xA1:
            case 0xA3:
                break; // it heard us
            default:
                tell.note("not known, ignored");
        }
    }

    /** 0x12: what the scale is. The answer is the unit for its display and the time. */
    private void about(byte[] data) {
        if (data.length <= 10) {
            tell.note("too short, ignored");
            return;
        }
        factor = data[10] == 1 ? 100f : 10f;
        if (configured) return;
        configured = true;
        // The unit has to be in it: openScale knows only 1 (kg) and 2 (lb), no value that leaves the display as it
        // is, and no message in which these scales reliably say what they show now.
        // Bytes 5 to 7 stay 0. On some of these scales they are switches: one turns the measuring of
        // the resistance off, another weighs babies.
        byte[] unit = sealed(new byte[] { 0x13, 0x09, protocol, (byte) (settings.pounds() ? 0x02 : 0x01), 0x10, 0, 0, 0, 0 });
        if (link.has(SERVICE_1, CONFIG_1)) link.write(SERVICE_1, CONFIG_1, unit);
        if (link.has(SERVICE_2, WRITE_2)) link.write(SERVICE_2, WRITE_2, unit);
        byte[] time = { 0x02, 0, 0, 0, 0 };
        putTime(time, 1);
        if (link.has(SERVICE_1, TIME_1)) link.write(SERVICE_1, TIME_1, time);
        if (link.has(SERVICE_2, WRITE_2)) link.write(SERVICE_2, WRITE_2, time);
    }

    /**
     * 0x10: the weight. Two layouts:
     *  - bytes 3, 4 weight, 5 final, 6 to 9 two resistances
     *  - byte 4 state, 5, 6 weight, 7 to 10 two resistances (only where 0x12 said "divide by 10")
     */
    private void weight(byte[] data) {
        if (data.length < 10) {
            tell.note("too short, ignored");
            return;
        }
        int state = u8(data[4]);
        boolean stateFirst = state <= 0x02 && factor == 10f;
        boolean done;
        int raw;
        int resistance;
        if (stateFirst) {
            if (data.length < 11) {
                tell.note("too short, ignored");
                return;
            }
            // State 1 of the 0xFF scales has no resistance yet. On the others it may be the last word.
            done = state == 0x02 || (state == 0x01 && !universal());
            raw = u16be(data[5], data[6]);
            resistance = u16be(data[7], data[8]);
        } else {
            done = data[5] == 1;
            raw = u16be(data[3], data[4]);
            resistance = u16be(data[6], data[7]);
        }
        float kg = raw / factor;
        if (kg >= 250f) kg /= 10f;

        if (!done) {
            moving(kg);
            return;
        }
        // The 0xFF scales want to hear that their final weight arrived.
        if (universal()) send(sealed(new byte[] { 0x1F, 0x05, protocol, 0x10, 0 }));
        finished(kg, resistance);
    }

    private void moving(float kg) {
        if (kg > EMPTY_KG) stoodOn = true;
        if (!armed) {
            lowestKg = Math.min(lowestKg, kg);
            if (kg > EMPTY_KG && kg < lowestKg + NEXT_KG) return; // the same person, getting off
            armed = true;
        }
        if (kg > EMPTY_KG) tell.counting(kg);
    }

    private void finished(float kg, int resistance) {
        if (kg <= EMPTY_KG) {
            armed = true;
            return;
        }
        boolean same = !armed && Math.abs(kg - lastKg) <= SAME_KG;
        // The scale repeats its final weight. Only a resistance that was missing is news.
        if (same && (lastHadOhm || resistance <= 0)) return;
        publish(kg, resistance);
    }

    /**
     * 0x23: a weigh-in that ended before we were connected. Bytes 6 to 9 are its time on the scale's
     * clock, 10 and 11 the weight in 1/100 kg, 13 to 16 two resistances, low byte first.
     */
    private void stored(byte[] data) {
        // With somebody on it now, a finished weigh-in is the one before theirs.
        if (lastKg > 0 || stoodOn) return;
        if (data.length < 17) {
            askAgainLater("no weigh-in in it");
            return;
        }
        float kg = u16be(data[10], data[11]) / 100f;
        if (kg <= EMPTY_KG || kg >= 300f) {
            askAgainLater("no weigh-in in it");
            return;
        }
        if (u32le(data, 6) + MAX_STORED_AGE_S < connectedAt) {
            askAgainLater("an old weigh-in, ignored");
            return;
        }
        publish(kg, u16le(data[13], data[14]));
    }

    private void askForStored() {
        if (!connected || lastKg > 0 || stoodOn || storedAsks >= MAX_STORED_ASKS) return;
        storedAsks++;
        send(sealed(new byte[] { 0x22, 0x06, protocol, 0x00, 0x03, 0 }));
    }

    private void askAgainLater(String why) {
        tell.note(why);
        dropRetry();
        if (storedAsks < MAX_STORED_ASKS) cancelRetry = settings.clock().later(STORED_RETRY_MS, this::askForStored);
    }

    private void dropRetry() {
        if (cancelRetry != null) cancelRetry.run();
        cancelRetry = null;
    }

    private void publish(float kg, int resistance) {
        dropRetry();
        lastKg = kg;
        lastHadOhm = resistance > 0;
        lowestKg = kg;
        armed = false;
        // The 0xFF scales send tenths of an ohm.
        float ohm = universal() ? resistance / 10f : resistance;
        Person p = settings.person();
        tell.reading(new ScaleReading(kg, ohm, p == null ? null : ohm > 0 ? body(kg, ohm, p) : ScaleReading.Body.ofWeight(kg, p)));
    }

    private ScaleReading.Body body(float kg, float ohm, Person p) {
        // openScale's calibration, without which the values would jump against the ones it saved.
        float impedance = universal() ? ohm : ohm < 410f ? 3.0f : 0.3f * (ohm - 400f);
        TrisaBody b = new TrisaBody(p.male, p.age, p.heightCm);
        return new ScaleReading.Body(kg, b.fatPercent(kg, impedance), b.waterPercent(kg, impedance),
                b.musclePercent(kg, impedance), b.boneKg(kg, impedance), p);
    }

    /** The newer scales whose protocol byte is 0xFF. */
    private boolean universal() {
        return protocol == (byte) 0xFF;
    }

    private void send(byte[] data) {
        if (link.has(SERVICE_2, WRITE_2)) link.write(SERVICE_2, WRITE_2, data);
        else if (link.has(SERVICE_1, CONFIG_1)) link.write(SERVICE_1, CONFIG_1, data);
        else tell.note("nowhere to write " + hex(data));
    }

    private byte[] withTime(byte[] data, int at) {
        putTime(data, at);
        return sealed(data);
    }

    private void putTime(byte[] data, int at) {
        int t = (int) (settings.clock().unixSeconds() - EPOCH);
        for (int i = 0; i < 4; i++) data[at + i] = (byte) (t >>> (8 * i));
    }

    /** The last byte is the sum of the others. */
    static byte[] sealed(byte[] data) {
        int sum = 0;
        for (int i = 0; i < data.length - 1; i++) sum += u8(data[i]);
        data[data.length - 1] = (byte) sum;
        return data;
    }
}
