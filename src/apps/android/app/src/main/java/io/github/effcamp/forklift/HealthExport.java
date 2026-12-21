package io.github.effcamp.forklift;

import androidx.health.connect.client.HealthConnectFeatures;
import androidx.health.connect.client.permission.HealthPermission;
import androidx.health.connect.client.records.*;
import androidx.health.connect.client.records.Record;
import androidx.health.connect.client.records.metadata.Device;
import androidx.health.connect.client.records.metadata.Metadata;
import androidx.health.connect.client.units.Energy;
import androidx.health.connect.client.units.Mass;
import com.getcapacitor.JSObject;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.List;
import kotlin.jvm.JvmClassMappingKt;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Every Health Connect record type ForkLift can send to the user's server, and each record as JSON
 * (docs/HEALTH_DATA.md). Nothing is corrected, merged or left out by value: that is decided when the
 * server's copy is read. Units are in the field names; numbers that stand for a choice (a sleep
 * stage, an exercise type) are Health Connect's own constants.
 *
 * Not here: the route of a workout (where the user was, a permission of its own per workout) and
 * medical records.
 *
 * Plain values in and out, so it is tested on the JVM (HealthExportTest).
 */
final class HealthExport {
    private HealthExport() {}

    /** A record type by the name the server keeps it under: its class without "Record". */
    static final class Type {
        final String name, permission;
        final Class<? extends Record> cls;
        /** The Health Connect feature it needs, 0 for none. */
        final int feature;

        Type(Class<? extends Record> cls, int feature) {
            this.cls = cls;
            this.feature = feature;
            String n = cls.getSimpleName();
            name = n.substring(0, n.length() - "Record".length());
            permission = HealthPermission.Companion.getReadPermission(JvmClassMappingKt.getKotlinClass(cls));
        }
    }

    private static final List<Type> TYPES = new ArrayList<>();
    private static void type(Class<? extends Record> cls) { TYPES.add(new Type(cls, 0)); }
    static {
        // In the order they are sent: the small ones first, so they are all there early, and the ones
        // with samples last.
        type(WeightRecord.class);
        type(BodyFatRecord.class);
        type(LeanBodyMassRecord.class);
        type(BoneMassRecord.class);
        type(BodyWaterMassRecord.class);
        type(BasalMetabolicRateRecord.class);
        type(HeightRecord.class);
        type(SleepSessionRecord.class);
        type(RestingHeartRateRecord.class);
        type(HeartRateVariabilityRmssdRecord.class);
        type(OxygenSaturationRecord.class);
        type(RespiratoryRateRecord.class);
        type(Vo2MaxRecord.class);
        type(BodyTemperatureRecord.class);
        type(BasalBodyTemperatureRecord.class);
        TYPES.add(new Type(SkinTemperatureRecord.class, HealthConnectFeatures.FEATURE_SKIN_TEMPERATURE));
        type(BloodPressureRecord.class);
        type(BloodGlucoseRecord.class);
        type(ExerciseSessionRecord.class);
        TYPES.add(new Type(PlannedExerciseSessionRecord.class, HealthConnectFeatures.FEATURE_PLANNED_EXERCISE));
        TYPES.add(new Type(MindfulnessSessionRecord.class, HealthConnectFeatures.FEATURE_MINDFULNESS_SESSION));
        type(NutritionRecord.class);
        type(HydrationRecord.class);
        type(MenstruationPeriodRecord.class);
        type(MenstruationFlowRecord.class);
        type(IntermenstrualBleedingRecord.class);
        type(CervicalMucusRecord.class);
        type(OvulationTestRecord.class);
        type(SexualActivityRecord.class);
        type(FloorsClimbedRecord.class);
        type(ElevationGainedRecord.class);
        type(WheelchairPushesRecord.class);
        type(StepsRecord.class);
        type(DistanceRecord.class);
        type(ActiveCaloriesBurnedRecord.class);
        type(TotalCaloriesBurnedRecord.class);
        type(StepsCadenceRecord.class);
        type(CyclingPedalingCadenceRecord.class);
        type(PowerRecord.class);
        type(SpeedRecord.class);
        type(HeartRateRecord.class);
    }

    static List<Type> types() { return TYPES; }

    static Type byName(String name) {
        for (Type t : TYPES) if (t.name.equals(name)) return t;
        return null;
    }

    private static Type of(Record r) {
        for (Type t : TYPES) if (t.cls == r.getClass()) return t;
        throw new IllegalArgumentException("not a known record type");
    }

    static Instant startOf(Record r) {
        return r instanceof InstantaneousRecord ? ((InstantaneousRecord) r).getTime() : ((IntervalRecord) r).getStartTime();
    }

    /** The earliest local day these records start on, or null. */
    static LocalDate oldestDay(List<? extends Record> records, ZoneId zone) {
        LocalDate day = null;
        for (Record r : records) {
            LocalDate d = startOf(r).atZone(zone).toLocalDate();
            if (day == null || d.isBefore(day)) day = d;
        }
        return day;
    }

    /** A record as health.upload takes it. */
    static JSObject json(Record r) throws JSONException {
        Metadata m = r.getMetadata();
        JSObject o = new JSObject();
        o.put("id", m.getId());
        o.put("type", of(r).name);
        o.put("origin", m.getDataOrigin().getPackageName());
        o.put("start", startOf(r).toEpochMilli());
        ZoneOffset zone, endZone = null;
        if (r instanceof IntervalRecord) {
            IntervalRecord i = (IntervalRecord) r;
            o.put("end", i.getEndTime().toEpochMilli());
            zone = i.getStartZoneOffset();
            endZone = i.getEndZoneOffset();
        } else zone = ((InstantaneousRecord) r).getZoneOffset();
        if (zone != null) o.put("zoneOffset", zone.getTotalSeconds());
        o.put("modified", m.getLastModifiedTime().toEpochMilli());

        JSONObject d = new JSONObject();
        fields(r, d);
        // Only where it says more than the start's: a night over a clock change, a flight.
        if (endZone != null && !endZone.equals(zone)) d.put("endZoneOffset", endZone.getTotalSeconds());
        d.put("recordingMethod", m.getRecordingMethod());
        if (m.getClientRecordId() != null) {
            d.put("clientRecordId", m.getClientRecordId());
            d.put("clientRecordVersion", m.getClientRecordVersion());
        }
        Device dev = m.getDevice();
        if (dev != null) {
            JSONObject v = new JSONObject();
            v.put("type", dev.getType());
            v.putOpt("manufacturer", dev.getManufacturer());
            v.putOpt("model", dev.getModel());
            d.put("device", v);
        }
        o.put("data", d);
        return o;
    }

    /** The day's steps as Health Connect adds them up, which counts two apps on one walk once. */
    static JSObject stepsDay(String source, LocalDate day, long steps, ZoneId zone, long now) throws JSONException {
        ZonedDateTime start = day.atStartOfDay(zone);
        JSObject o = new JSObject();
        o.put("id", stepsDayId(source, day));
        o.put("type", "StepsDaily");
        o.put("origin", "healthconnect.aggregate");
        o.put("start", start.toInstant().toEpochMilli());
        o.put("end", day.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli());
        o.put("zoneOffset", start.getOffset().getTotalSeconds());
        o.put("modified", now);
        o.put("data", new JSONObject().put("day", day.toString()).put("count", steps));
        return o;
    }

    static String stepsDayId(String source, LocalDate day) { return "steps-daily:" + source + ":" + day; }

    private static JSONArray pair(Instant t, double v) throws JSONException {
        return new JSONArray().put(t.toEpochMilli()).put(v);
    }

    private static JSONObject span(Instant start, Instant end) throws JSONException {
        return new JSONObject().put("start", start.toEpochMilli()).put("end", end.toEpochMilli());
    }

    private static void fields(Record rec, JSONObject d) throws JSONException {
        if (rec instanceof HeartRateRecord) {
            // [ms, beats a minute]
            JSONArray a = new JSONArray();
            for (HeartRateRecord.Sample s : ((HeartRateRecord) rec).getSamples())
                a.put(new JSONArray().put(s.getTime().toEpochMilli()).put(s.getBeatsPerMinute()));
            d.put("samples", a);
        } else if (rec instanceof SpeedRecord) {
            JSONArray a = new JSONArray(); // [ms, metres a second]
            for (SpeedRecord.Sample s : ((SpeedRecord) rec).getSamples()) a.put(pair(s.getTime(), s.getSpeed().getMetersPerSecond()));
            d.put("samples", a);
        } else if (rec instanceof PowerRecord) {
            JSONArray a = new JSONArray(); // [ms, watts]
            for (PowerRecord.Sample s : ((PowerRecord) rec).getSamples()) a.put(pair(s.getTime(), s.getPower().getWatts()));
            d.put("samples", a);
        } else if (rec instanceof StepsCadenceRecord) {
            JSONArray a = new JSONArray(); // [ms, steps a minute]
            for (StepsCadenceRecord.Sample s : ((StepsCadenceRecord) rec).getSamples()) a.put(pair(s.getTime(), s.getRate()));
            d.put("samples", a);
        } else if (rec instanceof CyclingPedalingCadenceRecord) {
            JSONArray a = new JSONArray(); // [ms, turns a minute]
            for (CyclingPedalingCadenceRecord.Sample s : ((CyclingPedalingCadenceRecord) rec).getSamples())
                a.put(pair(s.getTime(), s.getRevolutionsPerMinute()));
            d.put("samples", a);
        } else if (rec instanceof SkinTemperatureRecord) {
            SkinTemperatureRecord r = (SkinTemperatureRecord) rec;
            JSONArray a = new JSONArray(); // [ms, degrees above or below the baseline]
            for (SkinTemperatureRecord.Delta s : r.getDeltas()) a.put(pair(s.getTime(), s.getDelta().getCelsius()));
            d.put("deltas", a);
            if (r.getBaseline() != null) d.put("baselineCelsius", r.getBaseline().getCelsius());
            d.put("measurementLocation", r.getMeasurementLocation());
        } else if (rec instanceof SleepSessionRecord) {
            SleepSessionRecord r = (SleepSessionRecord) rec;
            JSONArray a = new JSONArray();
            for (SleepSessionRecord.Stage s : r.getStages()) a.put(span(s.getStartTime(), s.getEndTime()).put("stage", s.getStage()));
            d.put("stages", a);
            d.putOpt("title", r.getTitle());
            d.putOpt("notes", r.getNotes());
        } else if (rec instanceof ExerciseSessionRecord) exercise((ExerciseSessionRecord) rec, d);
        else if (rec instanceof PlannedExerciseSessionRecord) planned((PlannedExerciseSessionRecord) rec, d);
        else if (rec instanceof MindfulnessSessionRecord) {
            MindfulnessSessionRecord r = (MindfulnessSessionRecord) rec;
            d.put("mindfulnessType", r.getMindfulnessSessionType());
            d.putOpt("title", r.getTitle());
            d.putOpt("notes", r.getNotes());
        } else if (rec instanceof NutritionRecord) nutrition((NutritionRecord) rec, d);
        else if (rec instanceof StepsRecord) d.put("count", ((StepsRecord) rec).getCount());
        else if (rec instanceof WheelchairPushesRecord) d.put("count", ((WheelchairPushesRecord) rec).getCount());
        else if (rec instanceof FloorsClimbedRecord) d.put("floors", ((FloorsClimbedRecord) rec).getFloors());
        else if (rec instanceof DistanceRecord) d.put("meters", ((DistanceRecord) rec).getDistance().getMeters());
        else if (rec instanceof ElevationGainedRecord) d.put("meters", ((ElevationGainedRecord) rec).getElevation().getMeters());
        else if (rec instanceof HeightRecord) d.put("meters", ((HeightRecord) rec).getHeight().getMeters());
        else if (rec instanceof ActiveCaloriesBurnedRecord) d.put("kcal", ((ActiveCaloriesBurnedRecord) rec).getEnergy().getKilocalories());
        else if (rec instanceof TotalCaloriesBurnedRecord) d.put("kcal", ((TotalCaloriesBurnedRecord) rec).getEnergy().getKilocalories());
        else if (rec instanceof BasalMetabolicRateRecord) d.put("kcalPerDay", ((BasalMetabolicRateRecord) rec).getBasalMetabolicRate().getKilocaloriesPerDay());
        else if (rec instanceof HydrationRecord) d.put("liters", ((HydrationRecord) rec).getVolume().getLiters());
        else if (rec instanceof WeightRecord) d.put("kg", ((WeightRecord) rec).getWeight().getKilograms());
        else if (rec instanceof LeanBodyMassRecord) d.put("kg", ((LeanBodyMassRecord) rec).getMass().getKilograms());
        else if (rec instanceof BoneMassRecord) d.put("kg", ((BoneMassRecord) rec).getMass().getKilograms());
        else if (rec instanceof BodyWaterMassRecord) d.put("kg", ((BodyWaterMassRecord) rec).getMass().getKilograms());
        else if (rec instanceof BodyFatRecord) d.put("percent", ((BodyFatRecord) rec).getPercentage().getValue());
        else if (rec instanceof OxygenSaturationRecord) d.put("percent", ((OxygenSaturationRecord) rec).getPercentage().getValue());
        else if (rec instanceof RestingHeartRateRecord) d.put("bpm", ((RestingHeartRateRecord) rec).getBeatsPerMinute());
        else if (rec instanceof HeartRateVariabilityRmssdRecord) d.put("rmssdMs", ((HeartRateVariabilityRmssdRecord) rec).getHeartRateVariabilityMillis());
        else if (rec instanceof RespiratoryRateRecord) d.put("breathsPerMinute", ((RespiratoryRateRecord) rec).getRate());
        else if (rec instanceof Vo2MaxRecord) {
            d.put("mlPerMinutePerKg", ((Vo2MaxRecord) rec).getVo2MillilitersPerMinuteKilogram());
            d.put("measurementMethod", ((Vo2MaxRecord) rec).getMeasurementMethod());
        } else if (rec instanceof BodyTemperatureRecord) {
            d.put("celsius", ((BodyTemperatureRecord) rec).getTemperature().getCelsius());
            d.put("measurementLocation", ((BodyTemperatureRecord) rec).getMeasurementLocation());
        } else if (rec instanceof BasalBodyTemperatureRecord) {
            d.put("celsius", ((BasalBodyTemperatureRecord) rec).getTemperature().getCelsius());
            d.put("measurementLocation", ((BasalBodyTemperatureRecord) rec).getMeasurementLocation());
        } else if (rec instanceof BloodPressureRecord) {
            BloodPressureRecord r = (BloodPressureRecord) rec;
            d.put("systolicMmHg", r.getSystolic().getMillimetersOfMercury());
            d.put("diastolicMmHg", r.getDiastolic().getMillimetersOfMercury());
            d.put("bodyPosition", r.getBodyPosition());
            d.put("measurementLocation", r.getMeasurementLocation());
        } else if (rec instanceof BloodGlucoseRecord) {
            BloodGlucoseRecord r = (BloodGlucoseRecord) rec;
            d.put("mmolPerLiter", r.getLevel().getMillimolesPerLiter());
            d.put("specimenSource", r.getSpecimenSource());
            d.put("mealType", r.getMealType());
            d.put("relationToMeal", r.getRelationToMeal());
        } else if (rec instanceof MenstruationFlowRecord) d.put("flow", ((MenstruationFlowRecord) rec).getFlow());
        else if (rec instanceof CervicalMucusRecord) {
            d.put("appearance", ((CervicalMucusRecord) rec).getAppearance());
            d.put("sensation", ((CervicalMucusRecord) rec).getSensation());
        } else if (rec instanceof OvulationTestRecord) d.put("result", ((OvulationTestRecord) rec).getResult());
        else if (rec instanceof SexualActivityRecord) d.put("protectionUsed", ((SexualActivityRecord) rec).getProtectionUsed());
        // A menstruation period and bleeding between periods are their times alone.
    }

    private static void exercise(ExerciseSessionRecord r, JSONObject d) throws JSONException {
        d.put("exerciseType", r.getExerciseType());
        d.putOpt("title", r.getTitle());
        d.putOpt("notes", r.getNotes());
        d.putOpt("plannedExerciseSessionId", r.getPlannedExerciseSessionId());
        JSONArray segments = new JSONArray();
        for (ExerciseSegment s : r.getSegments())
            segments.put(span(s.getStartTime(), s.getEndTime()).put("segmentType", s.getSegmentType()).put("repetitions", s.getRepetitions()));
        d.put("segments", segments);
        JSONArray laps = new JSONArray();
        for (ExerciseLap l : r.getLaps()) {
            JSONObject o = span(l.getStartTime(), l.getEndTime());
            if (l.getLength() != null) o.put("meters", l.getLength().getMeters());
            laps.put(o);
        }
        d.put("laps", laps);
        // Where it went stays on the phone; that there is a route does not.
        d.put("hasRoute", !(r.getExerciseRouteResult() instanceof ExerciseRouteResult.NoData));
    }

    private static void planned(PlannedExerciseSessionRecord r, JSONObject d) throws JSONException {
        d.put("exerciseType", r.getExerciseType());
        d.putOpt("title", r.getTitle());
        d.putOpt("notes", r.getNotes());
        d.putOpt("completedExerciseSessionId", r.getCompletedExerciseSessionId());
        JSONArray blocks = new JSONArray();
        for (PlannedExerciseBlock b : r.getBlocks()) {
            JSONArray steps = new JSONArray();
            for (PlannedExerciseStep s : b.getSteps()) {
                JSONArray targets = new JSONArray();
                for (ExercisePerformanceTarget t : s.getPerformanceTargets()) targets.put(t.toString());
                // Goals and targets as Health Connect writes them out: a plan, not a measurement.
                JSONObject o = new JSONObject().put("exerciseType", s.getExerciseType()).put("phase", s.getExercisePhase())
                        .put("goal", s.getCompletionGoal().toString()).put("targets", targets);
                o.putOpt("description", s.getDescription());
                steps.put(o);
            }
            JSONObject o = new JSONObject().put("repetitions", b.getRepetitions()).put("steps", steps);
            o.putOpt("description", b.getDescription());
            blocks.put(o);
        }
        d.put("blocks", blocks);
    }

    private static void grams(JSONObject d, String name, Mass m) throws JSONException {
        if (m != null) d.put(name, m.getGrams());
    }

    private static void kcal(JSONObject d, String name, Energy e) throws JSONException {
        if (e != null) d.put(name, e.getKilocalories());
    }

    // Grams, whatever the nutrient; what the app that wrote it left out is left out here.
    private static void nutrition(NutritionRecord r, JSONObject d) throws JSONException {
        d.putOpt("name", r.getName());
        d.put("mealType", r.getMealType());
        kcal(d, "kcal", r.getEnergy());
        kcal(d, "kcalFromFat", r.getEnergyFromFat());
        JSONObject g = new JSONObject();
        grams(g, "biotin", r.getBiotin());
        grams(g, "caffeine", r.getCaffeine());
        grams(g, "calcium", r.getCalcium());
        grams(g, "chloride", r.getChloride());
        grams(g, "cholesterol", r.getCholesterol());
        grams(g, "chromium", r.getChromium());
        grams(g, "copper", r.getCopper());
        grams(g, "dietaryFiber", r.getDietaryFiber());
        grams(g, "folate", r.getFolate());
        grams(g, "folicAcid", r.getFolicAcid());
        grams(g, "iodine", r.getIodine());
        grams(g, "iron", r.getIron());
        grams(g, "magnesium", r.getMagnesium());
        grams(g, "manganese", r.getManganese());
        grams(g, "molybdenum", r.getMolybdenum());
        grams(g, "monounsaturatedFat", r.getMonounsaturatedFat());
        grams(g, "niacin", r.getNiacin());
        grams(g, "pantothenicAcid", r.getPantothenicAcid());
        grams(g, "phosphorus", r.getPhosphorus());
        grams(g, "polyunsaturatedFat", r.getPolyunsaturatedFat());
        grams(g, "potassium", r.getPotassium());
        grams(g, "protein", r.getProtein());
        grams(g, "riboflavin", r.getRiboflavin());
        grams(g, "saturatedFat", r.getSaturatedFat());
        grams(g, "selenium", r.getSelenium());
        grams(g, "sodium", r.getSodium());
        grams(g, "sugar", r.getSugar());
        grams(g, "thiamin", r.getThiamin());
        grams(g, "totalCarbohydrate", r.getTotalCarbohydrate());
        grams(g, "totalFat", r.getTotalFat());
        grams(g, "transFat", r.getTransFat());
        grams(g, "unsaturatedFat", r.getUnsaturatedFat());
        grams(g, "vitaminA", r.getVitaminA());
        grams(g, "vitaminB12", r.getVitaminB12());
        grams(g, "vitaminB6", r.getVitaminB6());
        grams(g, "vitaminC", r.getVitaminC());
        grams(g, "vitaminD", r.getVitaminD());
        grams(g, "vitaminE", r.getVitaminE());
        grams(g, "vitaminK", r.getVitaminK());
        grams(g, "zinc", r.getZinc());
        d.put("grams", g);
    }
}
