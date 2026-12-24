package io.github.effcamp.forklift;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.IOException;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class AppUpdateTest {
    @Rule public final TemporaryFolder folder = new TemporaryFolder();

    @Test
    public void keepsOneVersionInAFileOfItsOwn() throws IOException {
        File old = AppUpdate.apk(folder.getRoot(), 9000), now = AppUpdate.apk(folder.getRoot(), 9001);
        assertTrue(old.createNewFile() && now.createNewFile() && folder.newFile("app.apk").isFile());
        AppUpdate.dropOthers(folder.getRoot(), 9001);
        assertTrue(now.isFile());
        assertEquals(1, folder.getRoot().list().length);
        AppUpdate.dropOthers(new File(folder.getRoot(), "gone"), 9001);
    }

    @Test
    public void installsOnItsOwnOnlyWhenNobodyIsBusyWithTheApp() {
        assertTrue(AppUpdate.mayInstall(true, false, false, 7000, 100, 100));
        assertFalse("a workout or a rest", AppUpdate.mayInstall(false, false, false, 7000, 100, 100));
        assertFalse("on screen", AppUpdate.mayInstall(true, true, false, 7000, 100, 100));
        assertFalse("Android wants to ask", AppUpdate.mayInstall(true, false, true, 7000, 100, 100));
        assertFalse("nothing waits", AppUpdate.mayInstall(true, false, false, 0, 100, 100));
        assertFalse("one a day", AppUpdate.mayInstall(true, false, false, 7000, 99, 100));
    }

    @Test
    public void waitsUntilTheAppHasBeenAwayForAWhile() {
        assertEquals(AppUpdate.AWAY_MS, AppUpdate.delay(1000, 0));
        assertEquals(AppUpdate.AWAY_MS * 2, AppUpdate.delay(1000, 1000 + AppUpdate.AWAY_MS * 2));
    }

    @Test
    public void downloadsOverHttpsOnlyInARelease() {
        assertTrue(AppUpdate.urlAllowed("https://example.com/a.apk", false));
        assertFalse(AppUpdate.urlAllowed("http://example.com/a.apk", false));
        assertTrue(AppUpdate.urlAllowed("http://10.0.2.2/a.apk", true));
        assertFalse(AppUpdate.urlAllowed("file:///a.apk", true));
        assertFalse(AppUpdate.urlAllowed(null, true));
    }

    @Test
    public void writesAHashTheWaySha256sumDoes() {
        assertEquals("00ff0a", AppUpdate.hex(new byte[] { 0, -1, 10 }));
    }
}
