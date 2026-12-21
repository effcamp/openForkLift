package io.github.effcamp.forklift;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import androidx.health.connect.client.records.*;
import androidx.health.connect.client.records.Record;
import androidx.health.connect.client.records.metadata.DataOrigin;
import androidx.health.connect.client.records.metadata.Device;
import androidx.health.connect.client.records.metadata.Metadata;
import androidx.health.connect.client.units.*;
import com.getcapacitor.JSObject;
import java.lang.reflect.Constructor;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONObject;
import org.junit.Test;

// Issue 412: every record type as the JSON the server keeps. Made-up values.
public class HealthExportTest {
    private static final Instant T = Instant.parse("2026-05-03T06:00:00Z"), END = T.plusSeconds(1800);
    private static final ZoneOffset Z = ZoneOffset.ofHours(2);
    private static final Metadata META = new Metadata(Metadata.RECORDING_METHOD_AUTOMATICALLY_RECORDED, "rec-1",
            new DataOrigin("com.example.watch"), T.plusSeconds(5), "own-id", 3, new Device(Device.TYPE_WATCH, "Example", null));

    private static final PlannedExerciseSessionRecord PLAN = new PlannedExerciseSessionRecord(T, Z, END, Z, META,
            Collections.singletonList(new PlannedExerciseBlock(3, Collections.singletonList(new PlannedExerciseStep(
                    ExerciseSegment.EXERCISE_SEGMENT_TYPE_RUNNING, PlannedExerciseStep.EXERCISE_PHASE_ACTIVE,
                    new ExerciseCompletionGoal.DurationGoal(Duration.ofMinutes(5)),
                    Collections.singletonList(new ExercisePerformanceTarget.HeartRateTarget(120, 140)), "easy")), "block")),
            ExerciseSessionRecord.EXERCISE_TYPE_RUNNING, "Plan", null);

    private static final List<Record> ONE_OF_EACH = Arrays.asList(
            new WeightRecord(T, Z, Mass.kilograms(80.5), META),
            new BodyFatRecord(T, Z, new Percentage(18.5), META),
            new LeanBodyMassRecord(T, Z, Mass.kilograms(65), META),
            new BoneMassRecord(T, Z, Mass.kilograms(3.5), META),
            new BodyWaterMassRecord(T, Z, Mass.kilograms(45), META),
            new BasalMetabolicRateRecord(T, Z, Power.kilocaloriesPerDay(1700), META),
            new HeightRecord(T, Z, Length.meters(1.8), META),
            new SleepSessionRecord(T, Z, END, ZoneOffset.ofHours(1), META, "Night", null,
                    Collections.singletonList(new SleepSessionRecord.Stage(T, END, SleepSessionRecord.STAGE_TYPE_DEEP))),
            new RestingHeartRateRecord(T, Z, 52, META),
            new HeartRateVariabilityRmssdRecord(T, Z, 48.5, META),
            new OxygenSaturationRecord(T, Z, new Percentage(97), META),
            new RespiratoryRateRecord(T, Z, 14.5, META),
            new Vo2MaxRecord(T, Z, META, 47.5, Vo2MaxRecord.MEASUREMENT_METHOD_OTHER),
            new BodyTemperatureRecord(T, Z, META, Temperature.celsius(36.6), BodyTemperatureMeasurementLocation.MEASUREMENT_LOCATION_WRIST),
            new BasalBodyTemperatureRecord(T, Z, META, Temperature.celsius(36.4), BodyTemperatureMeasurementLocation.MEASUREMENT_LOCATION_WRIST),
            new SkinTemperatureRecord(T, Z, END, Z, META,
                    Collections.singletonList(new SkinTemperatureRecord.Delta(T, TemperatureDelta.celsius(-0.25))), Temperature.celsius(34),
                    SkinTemperatureRecord.MEASUREMENT_LOCATION_WRIST),
            new BloodPressureRecord(T, Z, META, Pressure.millimetersOfMercury(120), Pressure.millimetersOfMercury(80), 0, 0),
            new BloodGlucoseRecord(T, Z, META, BloodGlucose.millimolesPerLiter(5.5), 0, 0, 0),
            new ExerciseSessionRecord(T, Z, END, Z, META, ExerciseSessionRecord.EXERCISE_TYPE_RUNNING, "Run", "felt \"good\"",
                    Collections.singletonList(new ExerciseSegment(T, END, ExerciseSegment.EXERCISE_SEGMENT_TYPE_RUNNING, 0)),
                    Collections.singletonList(new ExerciseLap(T, END, Length.meters(5000))),
                    new ExerciseRoute(Collections.singletonList(new ExerciseRoute.Location(T, 12.5, 34.5, null, null, null)))),
            PLAN,
            new MindfulnessSessionRecord(T, Z, END, Z, META, MindfulnessSessionRecord.MINDFULNESS_SESSION_TYPE_BREATHING, null, null),
            nutrition(),
            new HydrationRecord(T, Z, END, Z, Volume.liters(0.25), META),
            new MenstruationPeriodRecord(T, Z, END, Z, META),
            new MenstruationFlowRecord(T, Z, META, MenstruationFlowRecord.FLOW_LIGHT),
            new IntermenstrualBleedingRecord(T, Z, META),
            new CervicalMucusRecord(T, Z, META, 0, 0),
            new OvulationTestRecord(T, Z, 0, META),
            new SexualActivityRecord(T, Z, META, 0),
            new FloorsClimbedRecord(T, Z, END, Z, 4, META),
            new ElevationGainedRecord(T, Z, END, Z, Length.meters(12), META),
            new WheelchairPushesRecord(T, Z, END, Z, 20, META),
            new StepsRecord(T, Z, END, Z, 1234, META),
            new DistanceRecord(T, Z, END, Z, Length.meters(900), META),
            new ActiveCaloriesBurnedRecord(T, Z, END, Z, Energy.kilocalories(55), META),
            new TotalCaloriesBurnedRecord(T, Z, END, Z, Energy.kilocalories(95), META),
            new StepsCadenceRecord(T, Z, END, Z, Collections.singletonList(new StepsCadenceRecord.Sample(T, 160)), META),
            new CyclingPedalingCadenceRecord(T, Z, END, Z, Collections.singletonList(new CyclingPedalingCadenceRecord.Sample(T, 85)), META),
            new PowerRecord(T, Z, END, Z, Collections.singletonList(new PowerRecord.Sample(T, Power.watts(210))), META),
            new SpeedRecord(T, Z, END, Z, Collections.singletonList(new SpeedRecord.Sample(T, Velocity.metersPerSecond(2.5))), META),
            new HeartRateRecord(T, Z, END, Z, Arrays.asList(new HeartRateRecord.Sample(T, 61), new HeartRateRecord.Sample(T.plusSeconds(1), 250)), META));

    // 40-odd nutrients in a row: the constructor by position, all left out but energy and protein.
    private static NutritionRecord nutrition() {
        for (Constructor<?> c : NutritionRecord.class.getConstructors()) {
            if (c.getParameterCount() != 49) continue;
            Object[] a = new Object[49];
            a[0] = T; a[1] = Z; a[2] = END; a[3] = Z; a[4] = META;
            a[8] = Energy.kilocalories(600);
            a[47] = "Lunch"; a[48] = MealType.MEAL_TYPE_LUNCH;
            try { return (NutritionRecord) c.newInstance(a); } catch (ReflectiveOperationException e) { throw new AssertionError(e); }
        }
        throw new AssertionError("no such constructor");
    }

    private static JSONObject data(String type) throws Exception {
        for (Record r : ONE_OF_EACH) {
            JSObject o = HealthExport.json(r);
            if (type.equals(o.getString("type"))) return o.getJSONObject("data");
        }
        throw new AssertionError(type);
    }

    @Test
    public void everyTypeHasItsOwnValues() throws Exception {
        assertEquals(HealthExport.types().size(), ONE_OF_EACH.size());
        Set<String> seen = new HashSet<>(), timesOnly = new HashSet<>(Arrays.asList("MenstruationPeriod", "IntermenstrualBleeding"));
        for (Record r : ONE_OF_EACH) {
            JSObject o = HealthExport.json(r);
            String type = o.getString("type");
            assertTrue(type, seen.add(type));
            assertEquals(r.getClass(), HealthExport.byName(type).cls);
            assertEquals("rec-1", o.getString("id"));
            assertEquals("com.example.watch", o.getString("origin"));
            assertEquals(T.toEpochMilli(), o.getLong("start"));
            assertEquals(T.toEpochMilli() + 5000, o.getLong("modified"));
            assertEquals(7200, o.getInt("zoneOffset"));
            assertEquals(type, r instanceof IntervalRecord, o.has("end"));
            JSONObject d = o.getJSONObject("data");
            assertEquals("own-id", d.getString("clientRecordId"));
            assertEquals(3, d.getLong("clientRecordVersion"));
            assertEquals("Example", d.getJSONObject("device").getString("manufacturer"));
            assertEquals(Device.TYPE_WATCH, d.getJSONObject("device").getInt("type"));
            // What every record has, and then something of its own.
            for (String k : Arrays.asList("clientRecordId", "clientRecordVersion", "device", "recordingMethod", "endZoneOffset")) d.remove(k);
            assertEquals(type + " " + d, timesOnly.contains(type), d.length() == 0);
        }
        assertNull(HealthExport.byName("Nothing"));
    }

    @Test
    public void samplesStagesAndUnits() throws Exception {
        long t = T.toEpochMilli();
        assertEquals("[[" + t + ",61],[" + (t + 1000) + ",250]]", data("HeartRate").getJSONArray("samples").toString());
        assertEquals(5, data("SleepSession").getJSONArray("stages").getJSONObject(0).getInt("stage"));
        assertEquals(3600, data("SleepSession").getInt("endZoneOffset"));
        assertEquals(80.5, data("Weight").getDouble("kg"), 1e-9);
        assertEquals(1700, data("BasalMetabolicRate").getDouble("kcalPerDay"), 1e-6);
        assertEquals(-0.25, data("SkinTemperature").getJSONArray("deltas").getJSONArray(0).getDouble(1), 1e-9);
        assertEquals(600, data("Nutrition").getDouble("kcal"), 1e-6);
        assertEquals("{}", data("Nutrition").getJSONObject("grams").toString());
        JSONObject step = data("PlannedExerciseSession").getJSONArray("blocks").getJSONObject(0).getJSONArray("steps").getJSONObject(0);
        assertTrue(step.getString("goal"), step.getString("goal").contains("PT5M"));
        assertTrue(step.toString(), step.getJSONArray("targets").getString(0).contains("120"));
    }

    @Test
    public void aRouteIsNamedAndNotSent() throws Exception {
        JSONObject run = data("ExerciseSession");
        assertTrue(run.getBoolean("hasRoute"));
        assertFalse(run.toString().contains("12.5"));
        assertEquals("felt \"good\"", run.getString("notes"));
        assertEquals(5000, run.getJSONArray("laps").getJSONObject(0).getDouble("meters"), 1e-9);
    }

    @Test
    public void whatAnAppDidNotSayIsLeftOut() throws Exception {
        JSObject o = HealthExport.json(new WeightRecord(T, null, Mass.kilograms(80), Metadata.unknownRecordingMethod()));
        assertFalse(o.has("zoneOffset"));
        assertFalse(o.has("end"));
        JSONObject d = o.getJSONObject("data");
        assertEquals(80, d.getDouble("kg"), 1e-9);
        assertEquals(0, d.getInt("recordingMethod"));
        assertEquals(d.toString(), 2, d.length());
    }

    @Test
    public void stepTotalsAreOneRecordADay() throws Exception {
        ZoneId zone = ZoneId.of("Europe/Lisbon");
        // The clock goes back that night: a day of 25 hours.
        JSObject o = HealthExport.stepsDay("phone-one", LocalDate.of(2026, 10, 25), 8000, zone, 42);
        assertEquals("steps-daily:phone-one:2026-10-25", o.getString("id"));
        assertEquals("StepsDaily", o.getString("type"));
        assertEquals(25 * 3600_000L, o.getLong("end") - o.getLong("start"));
        assertEquals(3600, o.getInt("zoneOffset"));
        assertEquals(8000, o.getJSONObject("data").getLong("count"));
        assertEquals("2026-10-25", o.getJSONObject("data").getString("day"));
    }

    @Test
    public void theOldestDayIsTheLocalOne() {
        StepsRecord late = new StepsRecord(Instant.parse("2026-05-03T23:30:00Z"), null, Instant.parse("2026-05-03T23:40:00Z"), null, 10, META);
        assertEquals(LocalDate.of(2026, 5, 4), HealthExport.oldestDay(Collections.singletonList(late), ZoneId.of("Europe/Madrid")));
        assertEquals(LocalDate.of(2026, 5, 3), HealthExport.oldestDay(Arrays.asList(late, late), ZoneOffset.UTC));
        assertNull(HealthExport.oldestDay(Collections.emptyList(), ZoneOffset.UTC));
    }

    // A permission missing from the manifest is one Health Connect never offers, and says nothing about.
    @Test
    public void theManifestAsksForEveryType() throws Exception {
        String manifest = new String(Files.readAllBytes(Paths.get("src/main/AndroidManifest.xml")), StandardCharsets.UTF_8);
        for (HealthExport.Type t : HealthExport.types()) {
            assertNotNull(t.permission);
            assertTrue(t.permission, manifest.contains("android:name=\"" + t.permission + "\""));
        }
        assertFalse(manifest.contains("READ_HEALTH_DATA_IN_BACKGROUND\""));
        assertFalse(manifest.contains("READ_EXERCISE_ROUTE"));
        assertFalse(manifest.contains("READ_MEDICAL_DATA"));
    }
}
