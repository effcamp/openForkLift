package io.github.effcamp.forklift;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;

/**
 * A file that is always whole: the one from before, or the new one. Written beside it, forced to the disk, and only
 * then given its name, which replaces the old one in one go. So neither a full disk, nor the app being ended, nor the
 * power going leaves half of one, or an empty one.
 *
 * What the app keeps on the phone goes through here (lib/save-file.ts): all of it is in one such file.
 */
final class SaveFile {
    private SaveFile() {}

    /** The file beside `name` that a write goes to first. */
    static String nextOf(String name) {
        return name.replaceFirst("\\.json$", ".next.json");
    }

    /** What the file holds, null when there is none. One that is there and cannot be read throws: that is not "none". */
    static String read(File dir, String name) throws IOException {
        try {
            return new String(Files.readAllBytes(new File(dir, name).toPath()), StandardCharsets.UTF_8);
        } catch (NoSuchFileException none) {
            return null;
        }
    }

    /** Returns once the new content would survive the power going. Throws when it could not be saved: the last good file is still there then. */
    static void write(File dir, String name, String data) throws IOException {
        File next = new File(dir, nextOf(name));
        try {
            try (FileOutputStream out = new FileOutputStream(next)) {
                out.write(data.getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
            }
            Files.move(next.toPath(), new File(dir, name).toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException e) {
            // What was written of it only takes room on a full disk.
            Files.deleteIfExists(next.toPath());
            throw e;
        }
        syncFolder(dir);
    }

    /** Removes the file, which needs no room on the disk. */
    static void drop(File dir, String name) throws IOException {
        Files.deleteIfExists(new File(dir, nextOf(name)).toPath());
        Files.deleteIfExists(new File(dir, name).toPath());
        syncFolder(dir);
    }

    // The new name is in the folder, which has to reach the disk as well. Where a system refuses that, the file itself is
    // whole all the same: what a power cut could bring back is the one from before.
    private static void syncFolder(File dir) {
        try (FileChannel folder = FileChannel.open(dir.toPath(), StandardOpenOption.READ)) {
            folder.force(true);
        } catch (IOException ignored) { /* the old name or the new one, each a whole file */ }
    }
}
