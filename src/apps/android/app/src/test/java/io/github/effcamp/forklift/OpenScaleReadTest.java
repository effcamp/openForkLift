package io.github.effcamp.forklift;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

// What openScale's provider hands over (its GenericValueJson.build, version 3 and later), as the page gets it.
public class OpenScaleReadTest {

    private static String value(String identity, String unit, String number, boolean derived) {
        return "{\"identity\":\"" + identity + "\",\"name\":\"" + identity.substring(identity.indexOf('.') + 1) + "\",\"unit\":\"" + unit
                + "\",\"inputType\":\"FLOAT\",\"isDerived\":" + derived + ",\"value\":" + number + "}";
    }

    @Test
    public void aMeasurementIsItsTimeAndItsNumbersWithTheirUnits() throws Exception {
        OpenScaleRead r = new OpenScaleRead();
        r.add(1_700_000_000_123L, "[" + value("builtin.weight", "kg", "81.4000015258789", false) + ","
                + value("builtin.body_fat", "%", "20.5", false) + "," + value("builtin.bmi", "", "24.7", true) + "]");
        JSONObject m = r.result().getJSONArray("weighIns").getJSONObject(0);
        assertEquals(1_700_000_000_123L, m.getLong("t"));
        assertEquals("[81.4,\"kg\"]", m.getJSONObject("values").getJSONArray("builtin.weight").toString());
        assertEquals("[20.5,\"%\"]", m.getJSONObject("values").getJSONArray("builtin.body_fat").toString());
        JSONObject names = r.result().getJSONObject("names");
        assertTrue(names.getJSONObject("builtin.bmi").getBoolean("derived"));
        assertFalse(names.getJSONObject("builtin.weight").getBoolean("derived"));
    }

    @Test
    public void aTextIsNamedButNotHandedOver() throws Exception {
        OpenScaleRead r = new OpenScaleRead();
        r.add(1, "[{\"identity\":\"builtin.comment\",\"name\":\"comment\",\"unit\":\"\",\"inputType\":\"TEXT\",\"text\":\"private words\"}]");
        assertTrue(r.result().getJSONObject("names").has("builtin.comment"));
        assertFalse(r.result().toString().contains("private words"));
    }

    @Test
    public void whatCannotBeReadIsAnEntryWithoutValues() throws Exception {
        OpenScaleRead r = new OpenScaleRead();
        r.add(1, null);
        r.add(2, "not a list");
        r.add(3, "[7, {\"value\":4}, {\"identity\":\"builtin.waist\"}]");
        assertEquals(3, r.result().getJSONArray("weighIns").length());
        for (int i = 0; i < 3; i++) assertEquals(0, r.result().getJSONArray("weighIns").getJSONObject(i).getJSONObject("values").length());
        assertEquals(0, r.result().getJSONObject("names").length());
    }
}
