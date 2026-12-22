package io.github.effcamp.forklift;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** One product after the other in front of the camera: each counts once for each time it is held up. */
public class ScanRowTest {
    private static final String OATS = "2001234510028";
    private static final String SKYR = "2001234510011";

    @Test
    public void aCodeCountsOnItsSecondRead() {
        ScanRow row = new ScanRow();
        assertFalse(row.read(OATS, 0));
        assertTrue(row.read(OATS, 40));
    }

    @Test
    public void aSingleReadOfSomethingElseDoesNotCount() {
        ScanRow row = new ScanRow();
        row.read(OATS, 0);
        assertFalse(row.read(SKYR, 40));
        assertFalse(row.read(OATS, 80));
        assertTrue(row.read(OATS, 120));
    }

    @Test
    public void heldUpForLongItCountsOnce() {
        ScanRow row = new ScanRow();
        row.read(OATS, 0);
        assertTrue(row.read(OATS, 40));
        for (long now = 80; now < 10_000; now += 40) assertFalse(row.read(OATS, now));
    }

    @Test
    public void outOfSightForAMomentItCountsAgain() {
        ScanRow row = new ScanRow();
        row.read(OATS, 0);
        assertTrue(row.read(OATS, 40));
        long back = 40 + ScanRow.GONE_MS;
        assertFalse(row.read(OATS, back));
        assertTrue(row.read(OATS, back + 40));
    }

    @Test
    public void twoCodesInOnePictureCountOnceEach() {
        ScanRow row = new ScanRow();
        int counted = 0;
        for (long now = 0; now < 5_000; now += 40) {
            if (row.read(OATS, now)) counted++;
            if (row.read(OATS, now + 1)) counted++;
            if (row.read(SKYR, now + 2)) counted++;
            if (row.read(SKYR, now + 3)) counted++;
        }
        assertTrue(counted == 2);
    }
}
