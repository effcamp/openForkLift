/*
 * openScale
 * Copyright (C) 2018  Maks Verver <maks@verver.ch>
 *               2025  olie.xdev <olie.xdeveloper@googlemail.com>
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 *
 * Changed for ForkLift on 2026-12-22: TrisaBodyAnalyzeLib.kt of openScale's commit 9ac4be8,
 * rewritten in Java. The formulas and their numbers are the same.
 */
package io.github.effcamp.forklift.scale;

/** Body values worked out from the weight and the body's resistance. */
final class TrisaBody {
    private final boolean male;
    private final int age;
    private final float heightCm;

    TrisaBody(boolean male, int age, float heightCm) {
        this.male = male;
        this.age = age;
        this.heightCm = heightCm;
    }

    private float bmi(float kg) {
        return kg * 1e4f / (heightCm * heightCm);
    }

    float waterPercent(float kg, float impedance) {
        return male
                ? 87.51f + (-1.162f * bmi(kg) - 0.00813f * impedance + 0.07594f * age)
                : 77.721f + (-1.148f * bmi(kg) - 0.00573f * impedance + 0.06448f * age);
    }

    float fatPercent(float kg, float impedance) {
        return male
                ? bmi(kg) * (1.479f + 4.4e-4f * impedance) + 0.1f * age - 21.764f
                : bmi(kg) * (1.506f + 3.908e-4f * impedance) + 0.1f * age - 12.834f;
    }

    float musclePercent(float kg, float impedance) {
        return male
                ? 74.627f + (-0.811f * bmi(kg) - 0.00565f * impedance - 0.367f * age)
                : 57.0f + (-0.694f * bmi(kg) - 0.00344f * impedance - 0.255f * age);
    }

    float boneKg(float kg, float impedance) {
        return male
                ? 7.829f + (-0.0855f * bmi(kg) - 5.92e-4f * impedance - 0.0389f * age)
                : 7.98f + (-0.0973f * bmi(kg) - 4.84e-4f * impedance - 0.036f * age);
    }
}
