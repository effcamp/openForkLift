# Notices

openNutrition, Copyright (C) 2026 Duarte Santos.
openNutrition's own code is licensed under the **GNU AGPL v3.0 or later** (see [LICENSE](../LICENSE)).

## App store exception

As an additional permission under section 7 of the AGPL v3.0, the copyright holder permits
distribution of the openNutrition mobile application through app store platforms (such as the
Apple App Store, TestFlight and Google Play) whose terms of service would otherwise be incompatible
with the AGPL, provided the corresponding source code remains available under the AGPL at the
project repository. This permission applies to the distribution channel only and does not
otherwise limit the license.

## Food and supplement data

The data keeps its own licence. Every record in the catalogue stores its source and attribution, and
the app shows them (About, and on each product).

| Source | Licence |
|---|---|
| [Open Food Facts](https://world.openfoodfacts.org) | Database: Open Database License (ODbL) 1.0. Product images: CC BY-SA 3.0. |
| [USDA FoodData Central](https://fdc.nal.usda.gov) | Public domain (CC0 1.0). Bundled in `catalogue/foods/`. |
| [Swiss Food Composition Database](https://naehrwertdaten.ch) (FSVO) | Free use including commercial, with the source acknowledged. Not bundled. |
| [NIH Dietary Supplement Label Database](https://dsld.od.nih.gov) | US government work, public domain. Bundled in `catalogue/foods/dsld/`. |

Details per source: [docs/FOOD_DATA.md](../docs/FOOD_DATA.md).

## Name and logo

The name openNutrition and the kiwi logo identify this project. The logo files are in the
[brand kit](https://opennutrition.ch/brand) for writing about the project and linking to it. A fork
that you distribute under another maintainer should carry its own name and icon, so people can tell
the two apart.

openNutrition is not related to opennutrition.app, an unrelated project with a similar name.

## Third-party software

The app is built on open-source packages (Next.js, React, Drizzle, PGlite, Capacitor and others),
each under its own licence; the full list is in `package.json` and `mobile/package.json`, and each
package's licence ships with it in `node_modules`.
