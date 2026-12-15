package io.github.effcamp.forklift;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class ReportPluginTest {
    @Test
    public void aPictureKeepsItsShapeWhenMadeSmaller() {
        assertArrayEquals(new int[] { 1080, 1900 }, ReportPlugin.fit(1080, 1900, 2000));
        assertArrayEquals(new int[] { 923, 2000 }, ReportPlugin.fit(1440, 3120, 2000));
    }

    @Test
    public void theReasonThatMattersMostIsInWords() {
        assertEquals("killed for low memory", ReportPlugin.exitReason(android.app.ApplicationExitInfo.REASON_LOW_MEMORY));
        assertEquals("crashed", ReportPlugin.exitReason(android.app.ApplicationExitInfo.REASON_CRASH));
        assertEquals("updated", ReportPlugin.exitReason(android.app.ApplicationExitInfo.REASON_PACKAGE_UPDATED));
        assertEquals("reason 99", ReportPlugin.exitReason(99));
    }
}
