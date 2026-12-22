package io.github.effcamp.forklift.scale;

/** One finished weigh-in: the weight, the body's resistance (0: not measured), and what follows from them. */
final class ScaleReading {
    final float kg;
    final float ohm;
    /** Null without knowing who stands there. */
    final Body body;

    ScaleReading(float kg, float ohm, Body body) {
        this.kg = kg;
        this.ohm = ohm;
        this.body = body;
    }

    /**
     * Everything openScale shows for a weigh-in on a scale like this, with its formulas. NaN: not known,
     * because the scale did not measure the resistance or the formula gave nothing a body can have.
     *
     * The first four are the driver's: from the scale, or worked out from the resistance. The rest needs
     * no scale, and openScale works it out for each weigh-in after it arrived
     * (MeasurementTransformationUseCase, DerivedValuesCalculator): BMI; lean mass as the weight without
     * the fat, a setting that is off there at first; and resting energy after Mifflin-St Jeor, its first
     * choice. Its energy use for the whole day is left out: it hangs on an activity level set in openScale.
     */
    static final class Body {
        final float fatPercent;
        final float waterPercent;
        final float musclePercent;
        final float boneKg;
        final float bmi;
        final float leanKg;
        final float restingKcal;

        Body(float kg, float fatPercent, float waterPercent, float musclePercent, float boneKg, ScaleDriver.Person p) {
            this.fatPercent = percent(fatPercent);
            this.waterPercent = percent(waterPercent);
            this.musclePercent = percent(musclePercent);
            this.boneKg = boneKg > 0 && boneKg < kg ? boneKg : Float.NaN;
            float m = p.heightCm / 100f;
            bmi = kg / (m * m);
            leanKg = kg * (1f - this.fatPercent / 100f);
            restingKcal = 10f * kg + 6.25f * p.heightCm - 5f * p.age + (p.male ? 5f : -161f);
        }

        /** Without a resistance: only what the weight says. */
        static Body ofWeight(float kg, ScaleDriver.Person p) {
            return new Body(kg, Float.NaN, Float.NaN, Float.NaN, Float.NaN, p);
        }

        private static float percent(float v) {
            return v > 0 && v < 100 ? v : Float.NaN;
        }
    }
}
