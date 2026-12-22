package io.github.effcamp.forklift;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.time.Instant;
import org.json.JSONObject;
import org.junit.Test;

/** A set logged while the app is gone moves "Still training?" (ForgottenAsk). */
public class ForgottenAskTest {
    private static final long NOW = Instant.parse("2026-12-22T17:30:00.400Z").toEpochMilli();

    /** As lib/forgotten-phone.ts plans it. */
    private static JSONObject planned() throws Exception {
        return new JSONObject().put("id", ForgottenAsk.ID).put("title", "Still training?").put("actionTypeId", "og-forgotten")
                .put("schedule", new JSONObject().put("at", "2026-12-22T17:45:00.000Z").put("allowWhileIdle", true))
                .put("extra", new JSONObject().put("forgotten", "w1").put("askMin", 45).put("at", 1L));
    }

    @Test
    public void countsFromTheSetAndItsRest() throws Exception {
        JSONObject n = ForgottenAsk.moved(planned(), "w1", NOW, 90_000);
        assertEquals("2026-12-22T18:16:30.000Z", n.getJSONObject("schedule").getString("at"));
        assertEquals(NOW + 90_000 + 45 * 60_000, n.getJSONObject("extra").getLong("at"));
        assertEquals("og-forgotten", n.getString("actionTypeId"));
        assertEquals("w1", n.getJSONObject("extra").getString("forgotten"));
        assertEquals("2026-12-22T18:15:00.000Z", ForgottenAsk.moved(planned(), "w1", NOW, 0).getJSONObject("schedule").getString("at"));
    }

    @Test
    public void leavesEveryOtherNotificationAlone() throws Exception {
        assertNull(ForgottenAsk.moved(null, "w1", NOW, 0));
        assertNull(ForgottenAsk.moved(planned(), "w2", NOW, 0));
        assertNull(ForgottenAsk.moved(planned(), "", NOW, 0));
        assertNull(ForgottenAsk.moved(planned().put("cancelled", true), "w1", NOW, 0));
        JSONObject older = planned(); // planned by a version that did not say after how long
        older.getJSONObject("extra").remove("askMin");
        assertNull(ForgottenAsk.moved(older, "w1", NOW, 0));
    }
}
