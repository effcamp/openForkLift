# openScale

openScale, Copyright (C) 2025 olie.xdev and (C) 2026 openScale contributors, licensed under the
**GNU GPL v3.0 or later** ([openScale-GPL-3.0.txt](openScale-GPL-3.0.txt)).
Source: <https://github.com/oliexdev/openScale>.

ForkLift reads a body scale over Bluetooth with code from openScale's commit `9ac4be8` of its Android
app, rewritten from Kotlin into Java on 2026-12-22. Each file keeps openScale's header and says what was
changed. They are in `src/apps/android/app/src/`:

| File here | From openScale |
|---|---|
| `main/…/scale/QnScale.java` | `QNHandler.kt`: what QN scales send and want to be told |
| `main/…/scale/TrisaBody.java` | `TrisaBodyAnalyzeLib.kt`: body fat, water, muscle and bone from the resistance |
| `test/…/scale/QnScaleTest.java` | `QNHandlerProtocolTest.kt`, `QNHandlerMatchTest.kt`: recorded messages and what they mean |
| `test/…/scale/TrisaBodyTest.java` | `TrisaBodyAnalyzeLibTest.kt`: openScale's numbers for eight people |

`ScaleReading.java` follows openScale in what it works out after a weigh-in (`DerivedValuesCalculator.kt`):
BMI, lean mass and resting energy. These are published formulas.

Section 13 of the GPL v3.0 allows combining it with a work under the GNU AGPL v3.0. These files stay under
the GPL v3.0 or later; ForkLift as a whole is under the AGPL v3.0 ([LICENSE](../LICENSE)).
