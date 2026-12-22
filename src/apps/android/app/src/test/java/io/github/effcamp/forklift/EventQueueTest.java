package io.github.effcamp.forklift;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;

import java.util.Arrays;
import org.json.JSONArray;
import org.junit.Test;

/** The Wear OS watch's events, waiting for the page: once each, in the watch's order, until acked. */
public class EventQueueTest {
    private static String ev(String id) {
        return "{\"id\":\"" + id + "\",\"type\":\"setDone\",\"wid\":\"w-1\",\"exId\":\"0025\",\"entryIdx\":0,\"setIdx\":1,\"w\":62.5,\"r\":7,\"at\":1761743100000,\"hr\":{\"avg\":128,\"max\":141}}";
    }

    @Test
    public void keepsTheWatchesOrderNotTheDeliveryOrder() {
        JSONArray q = new JSONArray();
        q = EventQueue.add(q, ev("b"), 2);
        q = EventQueue.add(q, ev("a"), 1);
        q = EventQueue.add(q, ev("c"), 3);
        JSONArray events = EventQueue.events(q);
        assertEquals(3, events.length());
        assertEquals("a", events.optJSONObject(0).optString("id"));
        assertEquals("b", events.optJSONObject(1).optString("id"));
        assertEquals("c", events.optJSONObject(2).optString("id"));
    }

    @Test
    public void passesTheEventThroughUntouched() {
        JSONArray q = EventQueue.add(new JSONArray(), ev("a"), 1);
        org.json.JSONObject e = EventQueue.events(q).optJSONObject(0);
        assertEquals(62.5, e.optDouble("w"), 0);
        assertEquals(141, e.optJSONObject("hr").optInt("max"));
        assertEquals(1761743100000L, e.optLong("at"));
    }

    @Test
    public void storesAnEventOnce() {
        JSONArray q = EventQueue.add(new JSONArray(), ev("a"), 1);
        assertSame(q, EventQueue.add(q, ev("a"), 1));
        assertEquals(1, EventQueue.events(q).length());
    }

    @Test
    public void refusesWhatIsNoEvent() {
        assertNull(EventQueue.add(new JSONArray(), "{\"type\":\"setDone\"}", 1));
        assertNull(EventQueue.add(new JSONArray(), "{\"id\":\"x\"}", 1));
        assertNull(EventQueue.add(new JSONArray(), "nope", 1));
        assertNull(EventQueue.add(new JSONArray(), null, 1));
    }

    @Test
    public void ackTakesOutOnlyWhatIsDone() {
        JSONArray q = new JSONArray();
        for (int i = 1; i <= 3; i++) q = EventQueue.add(q, ev("e" + i), i);
        q = EventQueue.ack(q, Arrays.asList("e1", "e3", "unknown"));
        JSONArray events = EventQueue.events(q);
        assertEquals(1, events.length());
        assertEquals("e2", events.optJSONObject(0).optString("id"));
    }

    @Test
    public void capsAQueueNobodyDrained() {
        JSONArray q = new JSONArray();
        for (int i = 0; i < EventQueue.MAX + 20; i++) q = EventQueue.add(q, ev("e" + i), i);
        JSONArray events = EventQueue.events(q);
        assertEquals(EventQueue.MAX, events.length());
        assertEquals("e20", events.optJSONObject(0).optString("id"));
    }

    @Test
    public void aBrokenFileIsAnEmptyQueue() {
        assertEquals(0, EventQueue.parse("{oops").length());
        assertEquals(0, EventQueue.parse(null).length());
    }

    /** Two watches on one phone (a Wear OS watch and a Garmin): each numbers its own events from 1. */
    @Test
    public void twoWatchesWithTheSameNumbersBothStay_eachInItsOwnOrder() {
        JSONArray q = new JSONArray();
        q = EventQueue.add(q, ev("wear-2"), 2);
        q = EventQueue.add(q, ev("garmin-1"), 1);
        q = EventQueue.add(q, ev("wear-1"), 1);
        q = EventQueue.add(q, ev("garmin-2"), 2);
        JSONArray events = EventQueue.events(q);
        assertEquals(4, events.length());
        java.util.List<String> ids = new java.util.ArrayList<>();
        for (int i = 0; i < events.length(); i++) ids.add(events.optJSONObject(i).optString("id"));
        assertEquals(true, ids.indexOf("wear-1") < ids.indexOf("wear-2"));
        assertEquals(true, ids.indexOf("garmin-1") < ids.indexOf("garmin-2"));
    }

    /** The app killed between the page's drain and its ack: the next drain hands the same events over again. */
    @Test
    public void whatWasDrainedButNeverAckedIsStillThere() {
        JSONArray q = new JSONArray();
        q = EventQueue.add(q, ev("a"), 1);
        q = EventQueue.add(q, ev("b"), 2);
        String onDisk = q.toString();
        assertEquals(2, EventQueue.events(EventQueue.parse(onDisk)).length());
        // the watch sends "a" again meanwhile (it has not heard): still once
        JSONArray again = EventQueue.add(EventQueue.parse(onDisk), ev("a"), 1);
        assertEquals(2, EventQueue.events(again).length());
        // acked, then resent by the watch once more: it is back in the queue (the page knows its id and skips it)
        JSONArray acked = EventQueue.ack(again, Arrays.asList("a", "b"));
        assertEquals(0, acked.length());
        assertEquals(1, EventQueue.add(acked, ev("a"), 1).length());
    }

    @Test
    public void failsOnPurpose() {
        org.junit.Assert.fail("on purpose, to see the pull request stop (#507)");
    }
}
