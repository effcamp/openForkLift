package io.github.effcamp.forklift;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import androidx.health.connect.client.HealthConnectClient;
import androidx.health.connect.client.records.HeartRateRecord;
import androidx.health.connect.client.records.metadata.Metadata;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import kotlin.coroutines.EmptyCoroutineContext;
import kotlinx.coroutines.BuildersKt;

/**
 * A pretend watch, in the debug build only: writes made-up heart rate to Health Connect, a reading every five
 * seconds going up and down between two rates every three minutes, for the last so many minutes. Only adb may
 * send it (android.permission.DUMP); e2e/README.md has the command.
 *
 *   adb shell am broadcast -n io.github.effcamp.forklift.test/io.github.effcamp.forklift.FakeWatchReceiver \
 *     --ei minutes 40 --ei low 95 --ei high 155
 */
public class FakeWatchReceiver extends BroadcastReceiver {
    private static final long EVERY_MS = 5000;
    private static final double WAVE_MS = 180000;

    @Override
    public void onReceive(Context context, Intent intent) {
        int minutes = intent.getIntExtra("minutes", 40), low = intent.getIntExtra("low", 95), high = intent.getIntExtra("high", 155);
        PendingResult result = goAsync();
        new Thread(() -> {
            try {
                write(context, minutes, low, high);
                Log.i("FakeWatch", "wrote " + minutes + " minutes");
            } catch (Throwable e) {
                Log.e("FakeWatch", "not written", e);
            } finally {
                result.finish();
            }
        }).start();
    }

    private static void write(Context context, int minutes, int low, int high) throws InterruptedException {
        long end = System.currentTimeMillis(), start = end - minutes * 60000L;
        List<HeartRateRecord.Sample> samples = new ArrayList<>();
        for (long t = start; t < end; t += EVERY_MS) {
            double up = (1 - Math.cos((t - start) / WAVE_MS * 2 * Math.PI)) / 2;
            samples.add(new HeartRateRecord.Sample(Instant.ofEpochMilli(t), Math.round(low + (high - low) * up)));
        }
        ZoneOffset zone = ZoneId.systemDefault().getRules().getOffset(Instant.ofEpochMilli(end));
        HeartRateRecord record = new HeartRateRecord(Instant.ofEpochMilli(start), zone, Instant.ofEpochMilli(end), zone,
                samples, Metadata.manualEntry());
        HealthConnectClient client = HealthConnectClient.getOrCreate(context);
        BuildersKt.runBlocking(EmptyCoroutineContext.INSTANCE,
                (scope, cont) -> client.insertRecords(Collections.singletonList(record), cont));
    }
}
