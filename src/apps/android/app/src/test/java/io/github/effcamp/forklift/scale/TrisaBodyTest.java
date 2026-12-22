/*
 * openScale
 * Copyright (C) 2025 olie.xdev <olie.xdeveloper@googlemail.com>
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
 * Changed for ForkLift on 2026-12-22: the fixtures of TrisaBodyAnalyzeLibTest.kt of openScale's
 * commit 9ac4be8, as a Java test. The numbers are openScale's.
 */
package io.github.effcamp.forklift.scale;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class TrisaBodyTest {

    @Test
    public void theSameNumbersAsOpenScale() {
        //    male   age  cm    kg   ohm  water       fat         muscle      bone
        check(true, 30, 180f, 80f, 500f, 57.031845f, 23.186619f, 40.767307f, 4.254889f);
        check(false, 28, 165f, 60f, 520f, 51.246567f, 27.63467f, 32.776436f, 4.575968f);
        check(true, 45, 175f, 95f, 430f, 51.385693f, 34.484245f, 30.524948f, 3.1716952f);
        check(false, 55, 160f, 50f, 600f, 55.407524f, 26.659752f, 27.356312f, 3.8092093f);
        check(true, 20, 190f, 65f, 480f, 64.203964f, 10.668964f, 49.972504f, 5.2273664f);
        check(false, 22, 155f, 55f, 510f, 49.936302f, 28.405312f, 33.747982f, 4.713689f);
        check(true, 35, 175f, 85f, 200f, 56.290474f, 25.228241f, 38.142612f, 3.9760387f);
        check(false, 40, 170f, 70f, 800f, 47.909973f, 35.216103f, 27.238312f, 3.7960525f);
    }

    private static void check(boolean male, int age, float cm, float kg, float ohm, float water, float fat, float muscle, float bone) {
        TrisaBody b = new TrisaBody(male, age, cm);
        assertEquals(water, b.waterPercent(kg, ohm), 1e-3f);
        assertEquals(fat, b.fatPercent(kg, ohm), 1e-3f);
        assertEquals(muscle, b.musclePercent(kg, ohm), 1e-3f);
        assertEquals(bone, b.boneKg(kg, ohm), 1e-3f);
    }
}
