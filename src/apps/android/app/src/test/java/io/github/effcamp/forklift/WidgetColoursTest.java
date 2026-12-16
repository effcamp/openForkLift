package io.github.effcamp.forklift;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class WidgetColoursTest {
    @Test
    public void widgetDarkensALightAccentOnWhiteOnly() {
        int brand = ThemeColors.ACCENT, white = 0xFFFFFFFF, card = 0xFF1C1C1E;
        int onWhite = OpenGymWidgetProvider.readableOn(brand, white);
        assertTrue(OpenGymWidgetProvider.contrast(onWhite, white) >= 3.0);
        assertEquals(brand, OpenGymWidgetProvider.readableOn(brand, card));
        assertEquals(0xFF0A84FF, OpenGymWidgetProvider.readableOn(0xFF0A84FF, white));   // blue already reads
    }

    @Test
    public void theAccentIsTheThemesYellow() {
        assertEquals(0xFFFFD24D, ThemeColors.ACCENT);
    }
}
