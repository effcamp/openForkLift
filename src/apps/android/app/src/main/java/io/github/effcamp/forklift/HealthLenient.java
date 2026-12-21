package io.github.effcamp.forklift;

import android.content.Context;
import android.health.connect.HealthConnectException;
import android.health.connect.HealthConnectManager;
import android.health.connect.ReadRecordsResponse;
import android.health.connect.changelog.ChangeLogsRequest;
import android.health.connect.changelog.ChangeLogsResponse;
import android.os.OutcomeReceiver;
import androidx.annotation.RequiresApi;
import androidx.health.connect.client.impl.platform.records.RecordConvertersKt;
import androidx.health.connect.client.impl.platform.request.RequestConvertersKt;
import androidx.health.connect.client.records.Record;
import androidx.health.connect.client.request.ReadRecordsRequest;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;

/**
 * The same page the Health Connect library just refused, read from Android itself. The library checks
 * more than Android does (a step count that starts and ends in the same millisecond is an error to
 * it), and one record it won't have fails the whole page, every time it is read. Here each record
 * is turned into the library's on its own, and only the ones it won't have are left out and counted.
 *
 * Android 14 and later, where Health Connect is part of the system. The two converters are the
 * library's own and not part of its public API: this file is what to look at when updating it.
 */
@RequiresApi(34)
final class HealthLenient {
    private HealthLenient() {}

    static final class Page {
        final List<Record> records = new ArrayList<>();
        final List<String> deleted = new ArrayList<>();
        int skipped;
        /** The next page, null for none; of changes, the token to go on from. */
        String next;
        boolean more;
    }

    static Page read(Context context, ReadRecordsRequest<? extends Record> req) throws Exception {
        CompletableFuture<ReadRecordsResponse<? extends android.health.connect.datatypes.Record>> f = new CompletableFuture<>();
        ask(context, req, f);
        ReadRecordsResponse<? extends android.health.connect.datatypes.Record> res = wait(f);
        Page p = new Page();
        add(p, res.getRecords());
        if (res.getNextPageToken() != -1) p.next = String.valueOf(res.getNextPageToken());
        return p;
    }

    @SuppressWarnings("unchecked")
    private static <T extends android.health.connect.datatypes.Record> void ask(Context context, ReadRecordsRequest<? extends Record> req,
            CompletableFuture<ReadRecordsResponse<? extends android.health.connect.datatypes.Record>> f) {
        manager(context).readRecords((android.health.connect.ReadRecordsRequest<T>) RequestConvertersKt.toPlatformRequest(req),
                Runnable::run, new OutcomeReceiver<ReadRecordsResponse<T>, HealthConnectException>() {
                    @Override public void onResult(ReadRecordsResponse<T> r) { f.complete(r); }
                    @Override public void onError(HealthConnectException e) { f.completeExceptionally(e); }
                });
    }

    static Page changes(Context context, String token) throws Exception {
        CompletableFuture<ChangeLogsResponse> f = new CompletableFuture<>();
        manager(context).getChangeLogs(new ChangeLogsRequest.Builder(token).build(), Runnable::run,
                new OutcomeReceiver<ChangeLogsResponse, HealthConnectException>() {
                    @Override public void onResult(ChangeLogsResponse r) { f.complete(r); }
                    @Override public void onError(HealthConnectException e) { f.completeExceptionally(e); }
                });
        ChangeLogsResponse res = wait(f);
        Page p = new Page();
        add(p, res.getUpsertedRecords());
        for (ChangeLogsResponse.DeletedLog d : res.getDeletedLogs()) p.deleted.add(d.getDeletedRecordId());
        p.next = res.getNextChangesToken();
        p.more = res.hasMorePages();
        return p;
    }

    private static void add(Page p, List<? extends android.health.connect.datatypes.Record> records) {
        for (android.health.connect.datatypes.Record r : records) {
            try {
                p.records.add(RecordConvertersKt.toSdkRecord(r));
            } catch (IllegalArgumentException e) {
                p.skipped++;
            }
        }
    }

    private static HealthConnectManager manager(Context context) { return context.getSystemService(HealthConnectManager.class); }

    // Android's own refusal of the call is the same one the library had: a token it does not know.
    private static <T> T wait(CompletableFuture<T> f) throws Exception {
        try {
            return f.get(60, TimeUnit.SECONDS);
        } catch (ExecutionException e) {
            Throwable c = e.getCause();
            if (c instanceof HealthConnectException && ((HealthConnectException) c).getErrorCode() == HealthConnectException.ERROR_INVALID_ARGUMENT)
                throw new IllegalArgumentException("refused");
            if (c instanceof Exception) throw (Exception) c;
            throw e;
        }
    }
}
