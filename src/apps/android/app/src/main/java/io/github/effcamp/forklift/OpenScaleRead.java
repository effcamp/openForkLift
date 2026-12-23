package io.github.effcamp.forklift;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What openScale's content provider says about its measurements, made small enough for the page
 * (OpenScalePlugin). No Android in it.
 *
 * Each measurement comes with a JSON list of its values (the column values_json, from version 3 of the
 * provider on): `identity` is openScale's lasting name for the kind ("builtin.body_fat"), `value` a number
 * in `unit`, which is always kg, %, kcal, Ohm, cm or nothing, whatever openScale shows. Texts and dates
 * have `text` in place of `value`.
 */
final class OpenScaleRead {
    /** The first version that names the kinds by `identity`. */
    static final int MIN_API = 3;

    private final JSONArray weighIns = new JSONArray();
    private final JSONObject names = new JSONObject();

    /** One row. One that can't be read is left out by itself and counted by the page as without a weight. */
    void add(long t, String valuesJson) throws JSONException {
        JSONObject values = new JSONObject();
        JSONArray all = listOf(valuesJson);
        for (int i = 0; i < all.length(); i++) {
            JSONObject v = all.optJSONObject(i);
            String identity = v == null ? "" : v.optString("identity", "");
            if (identity.isEmpty() || !(v.has("value") || v.has("text"))) continue;
            double number = v.optDouble("value", 0);
            if (Double.isNaN(number) || Double.isInfinite(number)) continue;
            values.put(identity, new JSONArray().put(rounded(number)).put(v.optString("unit", "")));
            if (!names.has(identity)) {
                JSONObject about = new JSONObject();
                about.put("name", v.optString("name", identity));
                about.put("derived", v.optBoolean("isDerived", false));
                names.put(identity, about);
            }
        }
        weighIns.put(new JSONObject().put("t", t).put("values", values));
    }

    /** { weighIns: [{ t, values: { identity: [number, unit] } }], names: { identity: { name, derived } } } */
    JSONObject result() throws JSONException {
        return new JSONObject().put("weighIns", weighIns).put("names", names);
    }

    private static JSONArray listOf(String json) {
        try {
            return new JSONArray(json == null ? "[]" : json);
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    /** openScale keeps floats: 81.4 would come as 81.4000015258789. */
    private static double rounded(double v) {
        return Math.round(v * 1000.0) / 1000.0;
    }
}
