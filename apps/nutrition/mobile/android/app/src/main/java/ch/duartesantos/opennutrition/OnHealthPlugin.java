package ch.duartesantos.opennutrition;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.contract.ActivityResultContract;
import androidx.health.connect.client.HealthConnectClient;
import androidx.health.connect.client.PermissionController;
import androidx.health.connect.client.records.HydrationRecord;
import androidx.health.connect.client.records.NutritionRecord;
import androidx.health.connect.client.records.Record;
import androidx.health.connect.client.records.metadata.Metadata;
import androidx.health.connect.client.units.Energy;
import androidx.health.connect.client.units.Mass;
import androidx.health.connect.client.units.Volume;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import kotlin.coroutines.EmptyCoroutineContext;
import kotlin.jvm.JvmClassMappingKt;
import kotlinx.coroutines.BuildersKt;
import org.json.JSONObject;

/**
 * Health Connect, write only: the Android side of what the iPhone app does with Apple Health
 * (ios/App/App/OnHealthPlugin.swift), with the same name and methods, so the page
 * (src/lib/client/appleHealth.ts) drives both. What a diary day adds up to goes to Health Connect as
 * one nutrition record spanning that day, and the water drunk as one hydration record, behind the
 * switch in Settings → App. Nothing is read back.
 *
 * Each record carries a client id of its own ("opennutrition-<day>-nutrition", "-water") and the
 * time of the write as its version, so writing a day again replaces what Health Connect has for
 * it, and removing a day finds exactly what openNutrition wrote.
 *
 * The client's API is Kotlin suspend functions, called from a worker thread through runBlocking
 * (as openGym does), which keeps the project Java-only. The library needs Android 8 and Health
 * Connect itself Android 9: below that every method answers "unsupported" before a Health Connect
 * class is touched.
 *
 *   status()             { status: 'available' | 'update' | 'missing' | 'unsupported', granted }
 *   requestPermissions() { granted }
 *   saveDay({ date: 'YYYY-MM-DD', values: { energy, protein, …, water } })
 *   removeDay({ date })
 *   openSettings()       Health Connect's data screen, or its store page when it is missing
 */
@CapacitorPlugin(name = "OnHealth")
public class OnHealthPlugin extends Plugin {

    private static final String PROVIDER = "com.google.android.apps.healthdata";
    private static final String WRITE_NUTRITION = "android.permission.health.WRITE_NUTRITION";
    private static final String WRITE_HYDRATION = "android.permission.health.WRITE_HYDRATION";

    // One at a time, in order: a remove queued behind a write must not overtake it.
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    private static boolean supported() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P;
    }

    private static Set<String> permissions() {
        Set<String> p = new HashSet<>();
        p.add(WRITE_NUTRITION);
        p.add(WRITE_HYDRATION);
        return p;
    }

    private String sdkStatus() {
        if (!supported()) return "unsupported";
        int s = HealthConnectClient.Companion.getSdkStatus(getContext(), PROVIDER);
        if (s == HealthConnectClient.SDK_AVAILABLE) return "available";
        if (s == HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) return "update";
        // Android 13 and lower need the Health Connect app; 14 and up have it built in
        return Build.VERSION.SDK_INT >= 34 ? "unsupported" : "missing";
    }

    private HealthConnectClient client() {
        return HealthConnectClient.Companion.getOrCreate(getContext(), PROVIDER);
    }

    @SuppressWarnings("unchecked")
    private Set<String> granted() throws InterruptedException {
        PermissionController pc = client().getPermissionController();
        return (Set<String>) BuildersKt.runBlocking(EmptyCoroutineContext.INSTANCE, (scope, cont) -> pc.getGrantedPermissions(cont));
    }

    @PluginMethod
    public void status(PluginCall call) {
        String status = sdkStatus();
        if (!"available".equals(status)) {
            call.resolve(new JSObject().put("status", status).put("granted", false));
            return;
        }
        worker.execute(() -> {
            try {
                // nutrition is what the switch is about; water may be refused on its own
                call.resolve(new JSObject().put("status", status).put("granted", granted().contains(WRITE_NUTRITION)));
            } catch (Throwable e) {
                call.reject(String.valueOf(e.getMessage()), "failed");
            }
        });
    }

    @PluginMethod
    @Override
    public void requestPermissions(PluginCall call) {
        if (!"available".equals(sdkStatus())) {
            call.resolve(new JSObject().put("granted", false));
            return;
        }
        ActivityResultContract<Set<String>, Set<String>> contract = PermissionController.createRequestPermissionResultContract(PROVIDER);
        startActivityForResult(call, contract.createIntent(getContext(), permissions()), "permissionsResult");
    }

    @ActivityCallback
    private void permissionsResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        ActivityResultContract<Set<String>, Set<String>> contract = PermissionController.createRequestPermissionResultContract(PROVIDER);
        Set<String> got = contract.parseResult(result.getResultCode(), result.getData());
        worker.execute(() -> {
            try {
                Set<String> now = new HashSet<>(granted());
                if (got != null) now.addAll(got);
                call.resolve(new JSObject().put("granted", now.contains(WRITE_NUTRITION)));
            } catch (Throwable e) {
                call.reject(String.valueOf(e.getMessage()), "failed");
            }
        });
    }

    private static LocalDate day(PluginCall call) {
        try {
            return LocalDate.parse(call.getString("date", ""));
        } catch (Exception e) {
            return null;
        }
    }

    private static String nutritionId(LocalDate d) {
        return "opennutrition-" + d + "-nutrition";
    }

    private static String waterId(LocalDate d) {
        return "opennutrition-" + d + "-water";
    }

    private static Mass grams(JSONObject v, String key) {
        double x = v.optDouble(key, Double.NaN);
        return Double.isNaN(x) || x <= 0 ? null : Mass.grams(x);
    }

    private static Mass milligrams(JSONObject v, String key) {
        double x = v.optDouble(key, Double.NaN);
        return Double.isNaN(x) || x <= 0 ? null : Mass.milligrams(x);
    }

    @PluginMethod
    public void saveDay(PluginCall call) {
        if (!"available".equals(sdkStatus())) {
            call.reject("Health Connect is not available", "unavailable");
            return;
        }
        LocalDate d = day(call);
        JSObject values = call.getObject("values", new JSObject());
        if (d == null) {
            call.reject("date is needed", "failed");
            return;
        }
        worker.execute(() -> {
            try {
                ZoneId zone = ZoneId.systemDefault();
                Instant start = d.atStartOfDay(zone).toInstant();
                Instant end = d.plusDays(1).atStartOfDay(zone).toInstant();
                // today is not over yet: Health Connect takes no records that end in the future
                Instant now = Instant.now();
                if (end.isAfter(now)) end = now.isAfter(start.plusSeconds(60)) ? now : start.plusSeconds(60);
                ZoneOffset so = zone.getRules().getOffset(start), eo = zone.getRules().getOffset(end);
                long version = System.currentTimeMillis();
                List<Record> records = new ArrayList<>();
                double kcal = values.optDouble("energy", Double.NaN);
                Energy energy = Double.isNaN(kcal) || kcal <= 0 ? null : Energy.kilocalories(kcal);
                // NutritionRecord's constructor, in its order: 42 nutrients (biotin … zinc), name, meal type
                NutritionRecord food = new NutritionRecord(
                    start, so, end, eo, Metadata.manualEntry(nutritionId(d), version),
                    null, milligrams(values, "caffeine"), null, energy, null, // biotin, caffeine, calcium, energy, energyFromFat
                    null, null, null, null, grams(values, "fibre"), // chloride, cholesterol, chromium, copper, dietaryFiber
                    null, null, null, null, null, // folate, folicAcid, iodine, iron, magnesium
                    null, null, null, null, null, // manganese, molybdenum, monounsaturatedFat, niacin, pantothenicAcid
                    null, null, null, grams(values, "protein"), null, // phosphorus, polyunsaturatedFat, potassium, protein, riboflavin
                    grams(values, "saturatedFat"), null, milligrams(values, "sodium"), grams(values, "sugars"), null, // saturatedFat, selenium, sodium, sugar, thiamin
                    grams(values, "carbohydrate"), grams(values, "fat"), null, null, null, // totalCarbohydrate, totalFat, transFat, unsaturatedFat, vitaminA
                    null, null, null, null, null, // vitaminB12, vitaminB6, vitaminC, vitaminD, vitaminE
                    null, null, // vitaminK, zinc
                    "openNutrition", 0 // the day's total, not one meal: MEAL_TYPE_UNKNOWN
                );
                records.add(food);
                double ml = values.optDouble("water", Double.NaN);
                boolean water = !Double.isNaN(ml) && ml > 0;
                if (water) records.add(new HydrationRecord(start, so, end, eo, Volume.milliliters(ml), Metadata.manualEntry(waterId(d), version)));
                BuildersKt.runBlocking(EmptyCoroutineContext.INSTANCE, (scope, cont) -> client().insertRecords(records, cont));
                // no water that day (any more): what was written before goes
                if (!water) delete(HydrationRecord.class, waterId(d));
                call.resolve();
            } catch (SecurityException e) {
                call.reject(e.getMessage(), "permission");
            } catch (Throwable e) {
                call.reject(String.valueOf(e.getMessage()), "failed");
            }
        });
    }

    @PluginMethod
    public void removeDay(PluginCall call) {
        if (!"available".equals(sdkStatus())) {
            call.reject("Health Connect is not available", "unavailable");
            return;
        }
        LocalDate d = day(call);
        if (d == null) {
            call.reject("date is needed", "failed");
            return;
        }
        worker.execute(() -> {
            try {
                delete(NutritionRecord.class, nutritionId(d));
                delete(HydrationRecord.class, waterId(d));
                call.resolve();
            } catch (SecurityException e) {
                call.reject(e.getMessage(), "permission");
            } catch (Throwable e) {
                call.reject(String.valueOf(e.getMessage()), "failed");
            }
        });
    }

    private void delete(Class<? extends Record> type, String clientId) throws InterruptedException {
        BuildersKt.runBlocking(EmptyCoroutineContext.INSTANCE, (scope, cont) ->
            client().deleteRecords(JvmClassMappingKt.getKotlinClass(type), Collections.emptyList(), Collections.singletonList(clientId), cont));
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        String status = sdkStatus();
        if ("unsupported".equals(status)) {
            call.reject("Health Connect is not available", "unavailable");
            return;
        }
        try {
            Intent intent = "available".equals(status)
                ? HealthConnectClient.Companion.getHealthConnectManageDataIntent(getContext(), PROVIDER)
                : new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + PROVIDER + "&url=healthconnect%3A%2F%2Fonboarding"));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()), "failed");
        }
    }
}
