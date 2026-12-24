package io.github.effcamp.forklift.scale;

import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * What a RENPHO RF-BMF01 tape says, for one connection. Written from the notes of four people who read theirs
 * (docs/design/MEASURING.md, "The tape's messages"); nothing here has met our own tape yet.
 *
 * Each message is one line of 20 letters, about ten a second:
 *
 *   *08420;00000;0001PM\n    84.2 cm, live, measuring around something, the display in cm
 *   *08420;00000;0001SM\n    the same, and the button was pressed: about four of these for one press
 *
 *  - The length is in 1/100 cm, whatever the display shows. Around something it already has the hook in it.
 *  - The digit before P or S: 0 measures straight, 1 around.
 *  - 20 zero bytes mean nothing. They also come in the middle of a press.
 *
 * Whatever is not exactly this is unknown, and no value: also a number where only zeros have been seen.
 */
final class TapeReader {
    interface Callbacks {
        /** Every message: what the tape shows now. */
        void live(double cm, boolean around);
        /**
         * One press of the button. `sure` is false when nothing was heard on this connection before it: that may be
         * an old one that is told again.
         */
        void press(double cm, boolean around, boolean sure);
        void unknown(String what);
    }

    private static final int LENGTH = 20;
    private static final Pattern LINE = Pattern.compile("\\*(\\d{5});00000;000([01])([PS])[MI]\\n");
    /** A message that came in pieces is put together only when they follow each other. */
    static final long PIECES_MS = 500;
    /** With no other message in between, more of the same press for this long. */
    static final long PRESS_MS = 1_500;

    private final ScaleClock clock;
    private final Callbacks tell;
    private final StringBuilder rest = new StringBuilder();
    private long restAt;
    private boolean pressing;
    private long pressedAt;
    private boolean heard;

    TapeReader(ScaleClock clock, Callbacks tell) {
        this.clock = clock;
        this.tell = tell;
    }

    static boolean isEmpty(byte[] data) {
        for (byte b : data) if (b != 0) return false;
        return true;
    }

    /** Letters as they are, a line's end as \n and anything else as its number. */
    static String readable(String raw) {
        StringBuilder out = new StringBuilder();
        for (char c : raw.toCharArray()) {
            if (c == '\n') out.append("\\n");
            else if (c >= 0x20 && c < 0x7F) out.append(c);
            else out.append(String.format("\\x%02x", (int) c));
        }
        return out.toString();
    }

    /** One message as it came: usually a line, but it may be a piece of one, or several. */
    void received(byte[] data) {
        if (isEmpty(data)) return;
        long now = clock.now();
        if (rest.length() > 0 && now - restAt > PIECES_MS) drop(rest.length());
        rest.append(new String(data, StandardCharsets.ISO_8859_1));
        restAt = now;
        while (rest.length() > 0) {
            if (rest.charAt(0) == 0) {
                rest.deleteCharAt(0);
                continue;
            }
            int start = rest.indexOf("*");
            if (start != 0) {
                drop(start < 0 ? rest.length() : start);
                continue;
            }
            // It ends too early: the rest of it is lost, and what follows is another one.
            int next = rest.indexOf("*", 1);
            int end = rest.indexOf("\n");
            if (next > 0 && next < LENGTH) drop(next);
            else if (end >= 0 && end < LENGTH - 1) drop(end + 1);
            else if (rest.length() < LENGTH) return;
            else line(rest.substring(0, LENGTH));
        }
    }

    private void drop(int letters) {
        String what = rest.substring(0, letters);
        rest.delete(0, letters);
        tell.unknown(readable(what));
    }

    private void line(String line) {
        Matcher m = LINE.matcher(line);
        if (!m.matches()) {
            drop(LENGTH);
            return;
        }
        rest.delete(0, LENGTH);
        // To the millimetre: the last digit has always been 0.
        double cm = Math.round(Integer.parseInt(m.group(1)) / 10.0) / 10.0;
        boolean around = m.group(2).equals("1");
        tell.live(cm, around);
        if (m.group(3).equals("P")) {
            pressing = false;
            heard = true;
            return;
        }
        long now = clock.now();
        boolean same = pressing && now - pressedAt <= PRESS_MS;
        pressing = true;
        pressedAt = now;
        if (same) return;
        boolean sure = heard;
        // Asked about once: a tape that says nothing else while it lies still can be pressed again.
        heard = true;
        tell.press(cm, around, sure);
    }
}
