package io.github.effcamp.forklift.scale;

import static org.junit.Assert.assertEquals;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.junit.Test;

/**
 * What the tape says. The messages marked "recorded" are from the captures of ha-renpho-smart-tape and Keel (both
 * MIT, licenses/renpho-tape.md), in their order.
 */
public class TapeReaderTest {
    private final TestClock clock = new TestClock();
    private final List<String> heard = new ArrayList<>();
    private String shown = "";
    private final TapeReader reader = new TapeReader(clock, new TapeReader.Callbacks() {
        @Override public void live(double cm, boolean around) { shown = cm + (around ? " around" : " straight"); }
        @Override public void press(double cm, boolean around, boolean sure) {
            heard.add("press " + cm + (around ? " around" : " straight") + (sure ? "" : " first"));
        }
        @Override public void unknown(String what) { heard.add("? " + what); }
    });

    private void send(String text) {
        reader.received(text.getBytes(StandardCharsets.ISO_8859_1));
        clock.pass(100);
    }

    private void send(int times, String text) {
        for (int i = 0; i < times; i++) send(text);
    }

    private void empty(int times) {
        for (int i = 0; i < times; i++) {
            reader.received(new byte[20]);
            clock.pass(100);
        }
    }

    private static byte[] hex(String hex) {
        String s = hex.replace(" ", "");
        byte[] out = new byte[s.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(s.substring(2 * i, 2 * i + 2), 16);
        return out;
    }

    /** dump-1724.log, 17:24:20 and on: a press, then five quick ones, with an empty message in the last. */
    @Test
    public void recordedPressesCountOnceEach() {
        send(56, "*03880;00000;0000PM\n");
        send(4, "*03880;00000;0000SM\n");
        send(51, "*03880;00000;0000PM\n");
        assertEquals(Collections.singletonList("press 38.8 straight"), heard);
        heard.clear();
        send(14, "*02110;00000;0000PM\n");
        send(4, "*02110;00000;0000SM\n");
        send(9, "*02110;00000;0000PM\n");
        send(4, "*02110;00000;0000SM\n");
        send(3, "*02110;00000;0000PM\n");
        send(1, "*02110;00000;0000SM\n");
        empty(1);
        send(7, "*02110;00000;0000SM\n");
        send(6, "*02110;00000;0000PM\n");
        assertEquals(Collections.nCopies(3, "press 21.1 straight"), heard);
    }

    /** dump-1744.log, 17:45:01: held at 29.9 cm, it jumps to 0 and then says so like a press, with empty ones between. */
    @Test
    public void recordedZeroingIsOnePressAtZero() {
        send(11, "*02990;00000;0000PM\n");
        empty(1);
        send("*00000;00000;0000PM\n");
        empty(3);
        send("*00000;00000;0000SM\n");
        empty(3);
        send("*00000;00000;0000SM\n");
        send(7, "*00000;00000;0000PM\n");
        assertEquals(Collections.singletonList("press 0.0 straight"), heard);
    }

    /** dump-1740.log: around something the hook is in the number already, and nothing is added here. */
    @Test
    public void recordedAroundIsTakenAsItIs() {
        send("*03000;00000;0001PM\n");
        assertEquals("30.0 around", shown);
        send("*02780;00000;0000PM\n");
        assertEquals("27.8 straight", shown);
        assertEquals(Collections.emptyList(), heard);
    }

    /** Keel: the display said 3.66 in and 12.4 in. The number is metric all the same. */
    @Test
    public void recordedInchesAreStillCentimetres() {
        reader.received(hex("2A30 3039 3330 3B30 3030 3030 3B30 3030 3050 490A"));
        assertEquals("9.3 straight", shown);
        reader.received(hex("2A30 3331 3530 3B30 3030 3030 3B30 3030 3050 490A"));
        reader.received(hex("2A30 3331 3530 3B30 3030 3030 3B30 3030 3053 490A"));
        assertEquals("31.5 straight", shown);
        assertEquals(Collections.singletonList("press 31.5 straight"), heard);
        // the same length with the display switched
        send("*08420;00000;0001PM\n");
        String inCm = shown;
        send("*08420;00000;0001PI\n");
        assertEquals(inCm, shown);
    }

    @Test
    public void aPressBeforeAnythingElseMayBeAnOldOne() {
        send(4, "*08420;00000;0001SM\n");
        send(3, "*08420;00000;0001PM\n");
        send(4, "*08420;00000;0001SM\n");
        assertEquals(Arrays.asList("press 84.2 around first", "press 84.2 around"), heard);
    }

    @Test
    public void aPressAfterAWhileIsAnotherOneAlsoWithNothingBetween() {
        send("*08420;00000;0001PM\n");
        send(4, "*08420;00000;0001SM\n");
        clock.pass(TapeReader.PRESS_MS);
        send(4, "*08430;00000;0001SM\n");
        assertEquals(Arrays.asList("press 84.2 around", "press 84.3 around"), heard);
    }

    @Test
    public void joinedAndCutMessagesArePutRight() {
        send("*08420;00000;0001PM\n*08420;00000;0001SM\n*08420;00000;0001SM\n*08420;00000;0001PM\n");
        assertEquals(Collections.singletonList("press 84.2 around"), heard);
        heard.clear();
        send("*0910");
        assertEquals("a piece is no value", "84.2 around", shown);
        send("0;00000;0001PM\n*0920");
        assertEquals("91.0 around", shown);
        send("0;00000;0001SM\n");
        assertEquals(Collections.singletonList("press 92.0 around"), heard);
        heard.clear();
        // empty ones stuck to a good one
        send("\0\0\0\0*08000;00000;0001PM\n");
        assertEquals("80.0 around", shown);
        assertEquals(Collections.emptyList(), heard);
    }

    @Test
    public void brokenMessagesAreNoValues() {
        send("*08420;00000;0001PM\n");
        send("*08");
        clock.pass(TapeReader.PIECES_MS);
        send("999;00000;0001SM\n"); // the end of another one, too late to belong to it
        send("*0850*09000;00000;0001PM\n");
        assertEquals("90.0 around", shown);
        send("*085;00000;0001SM\n");
        for (String odd : new String[] {
            "*0842O;00000;0001SM\n", "*08420,00000;0001SM\n", "*08420;00000;0002SM\n", "*08420;00000;0001XM\n",
            "*08420;00000;0001SF\n", "*08420;00001;0001SM\n", "*08420;00000;0011SM\n", "hello", "*-0842;00000;0001SM\n"
        }) send(odd);
        send(new String(new char[] { 0xFF, 0x01 }));
        assertEquals("90.0 around", shown);
        assertEquals(Arrays.asList(
                "? *08", "? 999;00000;0001SM\\n", "? *0850", "? *085;00000;0001SM\\n",
                "? *0842O;00000;0001SM\\n", "? *08420,00000;0001SM\\n", "? *08420;00000;0002SM\\n", "? *08420;00000;0001XM\\n",
                "? *08420;00000;0001SF\\n", "? *08420;00001;0001SM\\n", "? *08420;00000;0011SM\\n", "? hello", "? *-0842;00000;0001SM\\n",
                "? \\xff\\x01"), heard);
    }
}
