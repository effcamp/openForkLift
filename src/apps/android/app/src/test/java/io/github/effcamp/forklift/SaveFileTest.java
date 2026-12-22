package io.github.effcamp.forklift;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** The file all of the app's data is in: the old one or the new one, never half. */
public class SaveFileTest {
    private static final String NAME = "forklift-save.json";
    private static final String NEXT = "forklift-save.next.json";

    @Rule
    public TemporaryFolder folder = new TemporaryFolder();

    @Test
    public void readsBackWhatWasWrittenLast() throws IOException {
        File dir = folder.getRoot();
        assertNull(SaveFile.read(dir, NAME));
        SaveFile.write(dir, NAME, "{\"n\":1}");
        SaveFile.write(dir, NAME, "{\"note\":\"Bänkdrücken 💪\"}");
        assertEquals("{\"note\":\"Bänkdrücken 💪\"}", SaveFile.read(dir, NAME));
        assertArrayEquals(new String[] { NAME }, dir.list());
    }

    /** A write that was cut short left something beside the file, longer than what comes next. */
    @Test
    public void whatAnEarlierWriteLeftBesideItIsNeverRead() throws IOException {
        File dir = folder.getRoot();
        File next = new File(dir, NEXT);
        Files.write(next.toPath(), "{\"n\":1,\"half of a".getBytes(StandardCharsets.UTF_8));
        assertNull(SaveFile.read(dir, NAME));
        SaveFile.write(dir, NAME, "{}");
        assertEquals("{}", SaveFile.read(dir, NAME));
        assertFalse(next.exists());
    }

    /** No room, or no writing there: the file from before stays, and the write says that it failed. */
    @Test
    public void aWriteThatFailsLeavesTheLastGoodFile() throws IOException {
        File dir = folder.getRoot();
        SaveFile.write(dir, NAME, "{\"n\":1}");
        assertTrue(new File(dir, NEXT).mkdir());
        assertThrows(IOException.class, () -> SaveFile.write(dir, NAME, "{\"n\":2}"));
        assertEquals("{\"n\":1}", SaveFile.read(dir, NAME));
        SaveFile.write(dir, NAME, "{\"n\":3}");
        assertEquals("{\"n\":3}", SaveFile.read(dir, NAME));
    }

    @Test
    public void aMoveThatFailsLeavesNothingBehind() throws IOException {
        File dir = folder.getRoot();
        File inTheWay = new File(dir, NAME);
        assertTrue(new File(inTheWay, "x").mkdirs());
        assertThrows(IOException.class, () -> SaveFile.write(dir, NAME, "{}"));
        assertFalse(new File(dir, NEXT).exists());
        assertThrows(IOException.class, () -> SaveFile.read(dir, NAME));
    }

    @Test
    public void aDroppedFileIsGoneWithWhatWasBesideIt() throws IOException {
        File dir = folder.getRoot();
        SaveFile.drop(dir, NAME);
        SaveFile.write(dir, NAME, "{}");
        Files.write(new File(dir, NEXT).toPath(), new byte[] { 1 });
        SaveFile.drop(dir, NAME);
        assertEquals(0, dir.list().length);
        assertNull(SaveFile.read(dir, NAME));
    }
}
