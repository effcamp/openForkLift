package io.github.effcamp.forklift.scale;

import java.util.UUID;

/** Bytes and ids, for the drivers and the details. */
final class ScaleBytes {
    private ScaleBytes() { }

    private static final String BASE = "-0000-1000-8000-00805f9b34fb";

    static UUID uuid16(int id) {
        return UUID.fromString(String.format("%08x", id) + BASE);
    }

    /** "fff1" for a standard id, else all of it. */
    static String shortId(UUID id) {
        String s = id.toString();
        return s.startsWith("0000") && s.endsWith(BASE) ? s.substring(4, 8) : s;
    }

    static String hex(byte[] data) {
        if (data == null) return "";
        StringBuilder out = new StringBuilder();
        for (byte b : data) {
            if (out.length() > 0) out.append(' ');
            out.append(Character.forDigit((b >> 4) & 0xF, 16)).append(Character.forDigit(b & 0xF, 16));
        }
        return out.toString();
    }

    static int u8(byte b) {
        return b & 0xFF;
    }

    static int u16be(byte high, byte low) {
        return (u8(high) << 8) | u8(low);
    }

    static int u16le(byte low, byte high) {
        return (u8(high) << 8) | u8(low);
    }

    static long u32le(byte[] data, int at) {
        return u8(data[at]) | ((long) u8(data[at + 1]) << 8) | ((long) u8(data[at + 2]) << 16) | ((long) u8(data[at + 3]) << 24);
    }
}
