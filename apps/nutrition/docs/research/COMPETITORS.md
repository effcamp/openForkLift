# openNutrition: competitor research (2026-10-15)

Scope: MyFitnessPal, Cronometer, MacroFactor, Yazio, Lose It!, FatSecret, Lifesum, Carbon Diet Coach, Foodvisor, SnapCalorie, plus open source (OpenNutriTracker, Waistline, Open Food Facts app, Mealie).

How to read this:

- Prices are US App Store in-app purchase listings seen on 2026-10-15 unless noted. Most apps list many SKUs (regional tests, intro offers), so the "typical" price is the most common monthly/annual pair.
- A lot of 2026 "review" content on the web comes from competing AI-tracker vendors (nutrola.app, nutriscan.app, subger.com aggregators). I used those only where nothing better existed and say so. App Store listings and vendor blogs are weighted higher.
- "?" means I could not confirm it from a primary source in this round. Treat those cells as "check in the app before quoting".

---

## 1. Comparison table

| App | Price 2026 (US) and what is paywalled | Barcode | Photo AI | Adaptive TDEE | Micros | Supplements | Fasting | Recipes | Watch / widgets | Health write | Open source / self-host |
|---|---|---|---|---|---|---|---|---|---|---|---|
| MyFitnessPal | Free with ads. Premium ~$19.99/mo or $79.99/yr, Premium+ ~$99.99/yr. Barcode, meal scan, voice, custom macros, no ads all Premium | Paid (since 2022) | Paid ("Meal Scan") | No (static goals, AI Coach in Premium) | Partial (label nutrients) | No first-class | Tracker (tier unclear) | Save recipes, URL importer (long-standing), plans in Premium+ | Wear OS tile + complications, Apple Watch | Yes (Apple Health, Health Connect) | No |
| Cronometer | Free with ads. Gold $10.99/mo or $59.99/yr. Photo/voice, fasting, recipe importer, repeat items, Crono Coach are Gold | Free | Gold | No (static targets, "Crono Coach" in Gold) | Best in class (80+ nutrients, curated USDA/NCCDB) | Via custom foods, no schedule | Gold | Yes, URL importer Gold | Apple Watch logging, widgets? | Yes | No |
| MacroFactor | No free tier, 7-day trial. $11.99/mo, $47.99/6 mo, $71.99/yr | Included | Included (AI beta since 2025, photo + text) | Yes, the reference implementation (V3 + modifiers) | Good (research-grade entries, 56 nutrients on widgets) | Custom foods | No | Yes, AI recipe import from photo or text | Apple Watch (v5.4.0), home and lock screen widgets | Yes | No |
| Yazio | Free with ads. PRO ~$47.90/yr (intro $23.90) | Free | ? (PRO per third parties) | No | Basic (more in PRO) | No | Yes, many protocols in PRO | 2,900+ recipes, meal plans PRO | Apple Watch, widgets | Yes (Apple Health) | No |
| Lose It! | Free. Premium $39.99/yr typical, lifetime $49.99 to $59.99. Barcode, photo, voice, fasting, macros all Premium | Paid | Paid ("Snap It") | No (budget only) | Limited | No | Premium | Recipes yes | Apple Watch | Yes | No |
| FatSecret | Free core. Premium $38.99 to $59.99/yr, $10.49 to $14.99/mo. Meal plans, extra meal headings, water are Premium | Free | Free ("image recognition") per listing | No | Moderate | No | Only as a meal plan | Community recipes | Apple Watch app + complications | Yes (Apple Health, Fitbit) | No (sells its DB as an API) |
| Lifesum | Free limited. Premium $7.49/mo, $49.99/yr (many other SKUs up to $119.99) | Listed | Listed (photo, voice, text AI) | No | Basic | No | ? | 1000+ recipes, meal plans + grocery lists | Apple Watch | Writes food, nutrition, water, weight to Apple Health | No |
| Carbon Diet Coach | ~$9.99/mo, ~$99.99/yr (aggregator, unverified) | Yes (FatSecret DB) + label scanner | No? | Yes, weekly check-in, "feedback driven" | Limited | No | No | ? | ? | ? | No |
| Foodvisor | Premium ~$14.99/mo, $59.99 to $89.99/yr | Yes | Core feature | No | Premium | No | Premium programmes | Premium | Apple Watch (compat) | Apple Health | No |
| SnapCalorie | Premium ~$19.99/mo, $149/yr | Yes (per reviews) | Core, uses LiDAR on iPhone Pro | No | 100+ claimed | No | No | ? | ? | Apple Health | No (published Nutrition5k dataset) |
| OpenNutriTracker | Free, no ads, no account | Free (OFF) | Experimental, BYO key or self-hosted | No | 10 micros | No | Optional timer | Recipes + custom meals | No | ? | GPL-3.0, local encrypted storage |
| Waistline | Free, no ads | Free (OFF) | No | No | Configurable nutrients | No | No | Meals/recipes | No | No | GPL-3.0, Android only |
| Open Food Facts app | Free | Core | Robotoff "AI questions" for contribution | No | Label data | No | No | No | No | No | Yes (AGPL server, ODbL data) |
| Mealie | Free, self-hosted | No | AI recipe parsing (via providers) | No | Optional per recipe | No | No | Best in class: URL scraper, meal plan, shopping list | No | No | Yes (self-hosted, REST API) |
| **openNutrition (target)** | Free, self-hosted, no ads | Free (OFF + local cache) | Local via Ollama (gemma3:4b) | Planned (section 5) | Honest "unknown" values | First-class | ? | ? | via openGym/Capacitor later | Planned | AGPL, self-host |

Sources for the table are in section 2 next to each app.

---

## 2. Per-app notes

### MyFitnessPal

- Biggest database and brand, rated 4.7 from 2.4M ratings, ships almost weekly (v26.41.0, Oct 2026). https://apps.apple.com/us/app/myfitnesspal-calorie-counter/id341232718
- Barcode scanning, Meal Scan (photo) and voice logging are Premium; Premium+ adds meal planning, 1,500+ recipes and grocery delivery. AI Coach is Premium. Custom macro goals and Net Carbs mode are Premium. Same listing.
- Price: listing shows $19.99/mo and $79.99/yr SKUs, third parties report Premium+ at ~$99.99/yr. https://www.fitbudd.com/post/myfitnesspal-app-cost
- Barcode paywall came in October 2022 and is still the number one grievance. https://news.slashdot.org/story/22/08/25/1955238/myfitnesspal-paywalls-barcode-scanner-that-made-counting-calories-easy , https://www.pocket-lint.com/apps/news/162386-wow-myfitnesspal-put-its-popular-barcode-scanner-feature-behind-a-paywall
- Database is crowdsourced and anyone can add entries, so duplicates and wrong values are common. Same Slashdot coverage, plus review analysis https://kimola.com/reports/myfitnesspal-removes-free-barcode-scanner-feature-140890
- GLP-1 tracking (US/CA), intermittent fasting tracker, Wear OS tile and complications. App Store listing.
- Export: "Download your data" on the web gives CSVs with per-meal rows (Breakfast/Lunch/Dinner/Snacks) and daily totals; in-app export has been flaky. https://takeoutday.org/guides/how-to-export-myfitnesspal-data , https://pypi.org/project/myfitnesspal-converter
- Logging speed: 40 actions total in MacroFactor's Food Logging Speed Index (bronze), weak in plain search. https://macrofactor.com/fastest-food-logger/
- Photo accuracy: in an NIH test of 102 lab-prepared meals, MyFitnessPal, Lose It!, Cal AI and another app underestimated calories by about 250 to 345 kcal and fat by about 30 g. https://www.newswise.com/articles/photo-based-calorie-tracking-apps-may-underestimate-energy-in-meals

### Cronometer

- Free tier keeps the important stuff: barcode is explicitly free, full micronutrient tracking from curated sources (USDA, NCCDB). https://apps.apple.com/us/app/cronometer-calorie-counter/id1145935738
- Gold ($10.99/mo, $59.99/yr) adds photo and voice logging, fasting, recipe importer, "Repeat Items", deeper charts, Crono Coach, no ads. Same listing.
- Price has crept up (Gold was far cheaper a few years ago, reported as ~$2.99 to $5.99/mo). Competitor blog, treat with care: https://nutrola.app/en/blog/why-does-cronometer-cost-more-than-it-used-to
- Ads in the free tier annoy people enough to post on the official forum (ad bar covering the food list, lifestyle-brand promo in the notification dot). https://forums.cronometer.com/discussion/5241/stop-the-lifestyle-brand-advertising
- Database is curated, user foods go through vetting instead of being public crowd entries. https://pol1.lr.ggtyler.dev/r/cronometer/comments/1ijv5yu/cronometer_nutrition_app
- Supplements: no way to schedule an item to appear every day; staff suggest custom foods or "copy to today". Time-of-day stamps are Gold. Units cannot be changed (mcg vs mg). https://forums.cronometer.com/discussion/comment/11441/ , https://forums.cronometer.com/discussion/4337/can-i-time-when-i-eat-when-i-take-medicines-and-how-i-feel-and-when-symptoms-start
- Export: servings, daily nutrition, exercises, notes, biometrics as CSV. Because of a database licence, gram weights are sometimes replaced by "equivalent servings" in exports. https://github.com/jrmycanady/cronometer-export/blob/main/README.md , https://forums.cronometer.com/discussion/1725/default-units-for-export-wrong
- Speed: weak in search, 9 multi-add, 8 scan, 7 quick-add actions (9th overall in the MacroFactor index). https://macrofactor.com/fastest-food-logger/

### MacroFactor

- Paid only: $11.99/mo, $47.99/6 mo, $71.99/yr, 7-day trial. 4.8 from ~23K ratings. https://apps.apple.com/us/app/macrofactor-macro-tracker/id1553503471
- The reason people pay: the adaptive expenditure algorithm and weekly, adherence-neutral target updates (details in section 5). https://macrofactor.com/macrofactors-algorithms-and-core-philosophy/
- AI logging (beta since April 2025): photo or photo + text, several LLM prompts split the meal into ingredients, but each item is matched to real database foods, then lands on an editable "Plate" where recipes can be "exploded". https://macrofactor.com/ai-food-logging/
- 2025/2026 additions: label scanner and AI custom food creation (5.8.3), AI recipe import from photo or text (5.7.6). App Store listing above.
- Apple Watch app with eight logging workflows including voice AI ("coffee with croissant"), daily timeline, rings on watch faces, weight logging. https://macrofactor.com/version-5-4-0/ , https://macrofactor.com/mm-sept-2025/
- Widgets: home and lock screen, choose from 56 nutrients. https://macrofactor.com/mm-september-2023/
- They now ship a separate MacroFactor Workouts app (rest timers, cardio, Apple Health writes, workout nutrition insights). That is a direct competitor to the openGym + openNutrition pair. https://macrofactor.com/mm-feb-2026/
- Fastest logger by its own index: 26 actions total (10 search, 6 multi-add, 6 scan, 4 quick add). Vendor-run benchmark, but the methodology is public. https://macrofactor.com/fastest-food-logger/
- Complaints: price and no free tier, English-only, regional database gaps, setup complexity for casual users. Third-party summary: https://macaron.im/playbook/macrofactor-reddit-reviews

### Yazio

- 4.7 from ~51K ratings, v26.41.2 (Oct 2026). Barcode in the free calorie counter. PRO: custom meal plans, Fitbit/Garmin sync, mood/symptom/body metrics, long-term insights, in-depth food analysis, no ads. https://apps.apple.com/us/app/yazio-calorie-counter-diet/id946099227
- Price: $47.90/yr, with $23.90/yr intro offers. Same listing, plus https://nutriscan.app/blog/posts/yazio-pricing-2026-free-vs-pro-what-pro-unlocks-33b26f8fc7 (competitor source)
- Fasting is its brand hook (basic free, more protocols in PRO), 2,900+ recipes.
- Weak in the speed index (search weak, 9/8/8 for multi-add/scan/quick-add). https://macrofactor.com/fastest-food-logger/
- Strong in DACH, so it is the app many Swiss/German users will compare openNutrition with.

### Lose It!

- 4.8 from 781K ratings. Barcode, photo ("Snap It"), AI voice, fasting, meal planning and macro tracking are all listed as Premium. https://apps.apple.com/us/app/lose-it-calorie-counter/id297368629
- Premium typically $39.99/yr, lifetime offers $49.99 to $59.99. Same listing.
- Snap It reuses the same food-matching backend as text search; the company claims AI logging improves outcomes. https://www.accessnewswire.com/newsroom/en/publishing-and-media/lose-it-finds-ai-powered-logging-boosts-weight-loss-success-and-greater-nutrit-1015267
- Second fastest in the speed index (32 actions). https://macrofactor.com/fastest-food-logger/
- Complaints: double billing pushed to Apple, AI support bot loops, more ads and paywalls over time. https://ca.trustpilot.com/review/loseit.com?page=2
- Included in the NIH photo-accuracy test that found large underestimates. https://www.healthday.com/healthday-tv/nutrition/how-accurate-are-photo-based-calorie-apps-nih-puts-4-to-the-test

### FatSecret

- Most generous free tier among the big ones: diary, barcode, image recognition, macro goals, Apple Health/Fitbit, Apple Watch app with complications, all free per the listing. https://apps.apple.com/us/app/fatsecret-calorie-counter/id347184248
- Premium ($38.99 to $59.99/yr): dietitian meal plans (keto, Mediterranean, IF, high protein), advanced meal planning, six extra meal headings, water tracking. Same listing.
- "fatsecret Professional": share your diary with a dietitian for free. Interesting for coach/athlete setups.
- FatSecret also licenses its database as an API (Carbon uses it).
- Slowest of the bunch in quick-add (9 actions). https://macrofactor.com/fastest-food-logger/

### Lifesum

- 4.6 from 151K ratings. Tracking by barcode, AI photo, AI voice, AI text. Meal plans with grocery lists. Exports food calories, nutrition, water and weight to Apple Health. https://apps.apple.com/us/app/lifesum-healthy-eating/id286906691
- Premium $7.49/mo, $14.99/3 mo, $49.99/yr (plus many other SKUs up to $119.99). Same listing.
- Pretty UI but shallow micronutrients and user-submitted database (competitor review, low weight): https://nutrola.app/en/blog/lifesum-review-2026
- 10th in the speed index. https://macrofactor.com/fastest-food-logger/

### Carbon Diet Coach

- Coaching app by Layne Norton: weekly check-ins adjust macros. 2.70/2.71 releases added adjustable check-in day, an explanation for each adjustment, check-in history and early check-in. https://www.apkmirror.com/?p=8255081 , https://www.apkmirror.com/?p=9838717
- Food database is FatSecret-powered, plus barcode and label scanners. https://www.apkmirror.com/?p=8277318 , https://web.joincarbon.com/
- Still shipping in 2026 (2.76.x, June 2026). The old domain carbon.fit now redirects to a domain-for-sale page; the product lives at joincarbon.com.
- Price: aggregators list ~$9.99/mo to $21.99/mo and ~$99.99/yr; not confirmed from an official page. https://subger.com/en/service/carbon-diet
- 39 actions in the speed index (bronze). https://macrofactor.com/fastest-food-logger/

### Foodvisor

- Photo-first French app, 4.6 from 18K ratings. Premium: full micronutrient analysis, personalised programme, all fasting programmes, recipes, no ads. https://apps.apple.com/us/app/foodvisor-ai-calorie-counter/id1064020872
- Price: $14.99/mo, annual $59.99 to $89.99 depending on offer. Same listing and https://apppricinglab.com/iap/apple/1064020872
- Database stronger for European cuisine than elsewhere (competitor source). https://nutrola.app/en/blog/foodvisor-review-2026

### SnapCalorie

- Photo and voice logging, LiDAR depth on iPhone Pro to estimate volume, nutrition label scanner, 100+ nutrients, Apple Health. https://apps.apple.com/us/app/snapcalorie-ai-calorie-counter/id1574239307
- Claimed error for a 500 kcal dish: about ±80 kcal with LiDAR, ±130 kcal on a regular iPhone, versus ±265 kcal for people eyeballing. Numbers come from their own Nutrition5k dataset (5,000 dishes, weighed ingredients). Not independently validated. Same listing.
- Expensive: $19.99/mo, $149/yr. Same listing.

### OpenNutriTracker (open source)

- GPL-3.0, Android + iOS, no account/ads/analytics; data in AES-256 encrypted Hive boxes. ~2.7k stars. https://github.com/simonoppowa/OpenNutriTracker
- Sources: OFF for search and barcode, USDA FDC (CC0) and German BLS (CC BY 4.0) served from a Supabase backend.
- Features: meal slots with per-meal targets, 10 micronutrients, recipes, water, weight, optional fasting timer, kcal/kJ, JSON/CSV export and import with QR sharing, experimental AI with your own key or a self-hosted server.
- No sync between devices and no adaptive TDEE. That is the gap a self-hosted server like openNutrition fills.

### Waistline (open source)

- GPL-3.0, Android (Cordova), F-Droid and Play, local database, OFF + USDA, French CIQUAL community DB, upload to OFF from the app. ~750 stars. https://github.com/davidhealey/waistline
- No cloud sync; backup by import/export only.

### Open Food Facts app

- Scanner-first app (v4.23.0 on F-Droid, Jan 2026): Nutri-Score, NOVA, Eco-Score, allergens, vegan/palm-oil detection, users answer Robotoff AI questions and add photos for missing products. https://f-droid.org/en/packages/openfoodfacts.github.scrachx.openfood/
- Not a tracker. Relevant as the upstream openNutrition should contribute to (see licensing).

### Mealie (open source recipes)

- Self-hosted recipe manager: URL import via a scraper of supported sites, paste HTML/JSON, calendar meal plans with random pick, shopping lists built from recipe ingredients, scheduled webhooks, REST API with OpenAPI docs, AI providers. https://mealie.io/
- Natural integration partner instead of a competitor: same homelab audience. openNutrition could import recipes (with ingredients) from a Mealie instance via its API.

---

## 2b. UX, UI and settings patterns across the category

These are the patterns that repeat across the apps above. Where a detail comes from App Store screenshots or general product knowledge rather than a cited page, it is marked "(observed, verify)".

Logging flows

- Fastest paths everyone has: recents/frequents on the search screen, barcode, quick add kcal/macros, copy a meal or a whole day. Cronometer puts "Repeat Items" behind Gold, which users notice. https://apps.apple.com/us/app/cronometer-calorie-counter/id1145935738
- Multi-add (select several foods, then confirm once) is what separates 6 actions from 9. https://macrofactor.com/fastest-food-logger/
- AI entry points are converging on one "AI" button that accepts photo, photo + text, or voice, and returns an editable list instead of a single number (MacroFactor, Lifesum, SnapCalorie, Lose It). https://macrofactor.com/ai-food-logging/ , https://apps.apple.com/us/app/lifesum-healthy-eating/id286906691
- Label scanning for missing products has become standard in 2025/2026 (MacroFactor, SnapCalorie, Carbon).
- Recipe import from URL is common but usually paid (Cronometer Gold) or limited; nobody handles "total cooked weight" nicely (observed, verify).

Dashboard and charts

- Two schools: rings (MacroFactor watch faces, Lifesum, Yazio) and horizontal bars per macro (Cronometer, MFP). Lifters tend to want "protein left" as a big number rather than a ring percentage (observed, verify).
- Trend charts that matter: trend weight vs scale weight (MacroFactor, Hacker's Diet style), expenditure over time, 7-day average intake vs target. Cronometer is strongest for nutrient-over-time charts (Gold).
- Dark mode is table stakes in all the commercial apps (observed, verify).
- Widgets: MacroFactor lets you pick any of 56 nutrients for home and lock screen widgets. https://macrofactor.com/mm-september-2023/
- Watch: MacroFactor (full logging), FatSecret (app + complications), MFP (Wear OS tile + complications). https://macrofactor.com/version-5-4-0/ , https://apps.apple.com/us/app/fatsecret-calorie-counter/id347184248

Settings

- Units: kcal vs kJ (OpenNutriTracker has it, important for CH/AU), kg/lb, g/oz, metric height. https://github.com/simonoppowa/OpenNutriTracker
- Goals: calorie and macro goals by grams or %; per-meal targets (OpenNutriTracker); per-weekday distribution in coaching apps (observed, verify). Custom macro goals are Premium in MFP. https://apps.apple.com/us/app/myfitnesspal-calorie-counter/id341232718
- Macro modes: balanced, low-fat, low-carb, keto, with protein set first and a fat floor (MacroFactor). https://help.macrofactorapp.com/en/articles/222-how-does-macrofactor-make-adjustments-for-a-weight-gain-or-weight-loss-goal
- Meal slots: 4 default (breakfast/lunch/dinner/snacks); FatSecret charges for six extra custom meal headings. https://apps.apple.com/us/app/fatsecret-calorie-counter/id347184248 . Lifters often want "pre-workout / post-workout / shake" slots, so make slots free and renameable.
- Reminders: log reminders and weigh-in reminders are universal; Carbon lets you choose the check-in day and check in early. https://www.apkmirror.com/?p=9838717

Data model observations

- Serving units: per 100 g as base plus named servings (piece, cup, scoop) with gram weights. Cronometer's export reveals that some licensed DBs do not allow showing gram weights, a sign to keep grams as the canonical unit. https://forums.cronometer.com/discussion/1725/default-units-for-export-wrong
- Recipes: nested recipes are supported by MacroFactor ("explode" a recipe into foods) and Mealie-style ingredient lists. https://macrofactor.com/ai-food-logging/
- Offline: the open-source apps are local-first with no sync (OpenNutriTracker, Waistline); the commercial apps are cloud-first. openNutrition can be both: PWA offline queue plus own server, as openGym already does with `_rev`/`baseRev` sync.

---

## 3. Top user complaints across the category

| # | Complaint | Evidence | openNutrition status |
|---|---|---|---|
| 1 | Barcode scanner behind a paywall | MFP since Oct 2022 (https://news.slashdot.org/story/22/08/25/1955238/myfitnesspal-paywalls-barcode-scanner-that-made-counting-calories-easy), Lose It lists it as Premium (https://apps.apple.com/us/app/lose-it-calorie-counter/id297368629) | Solved: free barcode via OFF, cache locally |
| 2 | Ads in free tiers, even over the food list | Cronometer forum (https://forums.cronometer.com/discussion/5241/stop-the-lifestyle-brand-advertising), MFP Premium sells "ad-free logging" | Solved: no ads ever |
| 3 | Rising subscription prices, many SKUs, billing trouble | Cronometer price creep, Lose It double charges (https://ca.trustpilot.com/review/loseit.com?page=2), MacroFactor has no free tier (https://macaron.im/playbook/macrofactor-reddit-reviews) | Solved: self-hosted, free |
| 4 | Wrong or duplicate crowdsourced entries | MFP crowdsourcing (https://kimola.com/reports/myfitnesspal-removes-free-barcode-scanner-feature-140890), even "verified" entries wrong in Lose It threads | Partly: honest "unknown" values instead of fake zeros, show source per value (OFF / FDC / Swiss DB / user). Could add a "verified vs community" badge and prefer FDC/Swiss generic foods for whole foods |
| 5 | AI photo estimates are too low, especially fats | NIH test: 250 to 345 kcal and ~30 g fat underestimated across MFP, Lose It, Cal AI (https://www.newswise.com/articles/photo-based-calorie-tracking-apps-may-underestimate-energy-in-meals) | Could solve better than most: Ollama output is only a draft, always map to real foods (MacroFactor pattern), ask an explicit "cooking fat / sauce?" follow-up, show a confidence range |
| 6 | Slow logging, too many taps | Action counts from 26 to 40+ (https://macrofactor.com/fastest-food-logger/) | Could solve: measure our own action counts with the same four use cases, target MacroFactor-level (≤6 actions for scan) |
| 7 | Supplements are an afterthought (no repeat, no timing, mcg/mg units) | Cronometer forum (https://forums.cronometer.com/discussion/comment/11441/) | Solved by design: supplements first-class, stacks, schedules, dose units |
| 8 | Data lock-in, broken or lossy exports | MFP in-app export flaky (https://takeoutday.org/guides/how-to-export-myfitnesspal-data), Cronometer drops grams in export for licensing reasons (https://forums.cronometer.com/discussion/1725/default-units-for-export-wrong) | Solved/could solve: full JSON + CSV export of own DB; importers for MFP and Cronometer CSV are a strong switching hook |
| 9 | Privacy: food photos and health data sent to vendors' clouds | Implicit in every AI tracker; OpenNutriTracker exists largely for this reason (https://github.com/simonoppowa/OpenNutriTracker) | Solved: local Ollama, own server |
| 10 | Regional database gaps (Swiss/European products, English-only apps) | MacroFactor regional gaps and English-only, Foodvisor thin outside Europe (https://nutrola.app/en/blog/foodvisor-review-2026, competitor source) | Could solve: OFF is strong in CH/FR/DE, add the Swiss Food Composition Database for generic foods, translate UI like openGym does |
| 11 | Targets do not adapt, or adapt in a way users cannot follow | Carbon added "explanation for each adjustment" (https://www.apkmirror.com/?p=9838717) because users asked "why" | Could solve: adaptive TDEE with a visible "why this changed" card |
| 12 | Support via AI bots that loop | Lose It Trustpilot (above) | Not applicable (self-hosted); GitHub/Discord like openGym |

---

## 4. Ten ideas worth stealing

1. **Adherence-neutral weekly check-in with adaptive expenditure**
   - Who: MacroFactor (and Carbon).
   - Why for lifters: cut/bulk phases are the main reason openGym users would track food at all; a target that follows real expenditure instead of a guess is the killer feature, and nobody open source has it.
   - How: nightly job computes the expenditure estimate (section 5), a weekly check-in screen proposes new targets, user accepts. Store each check-in row (date, old/new TDEE, trend slope, logged days) for history.

2. **"Why did my target change" explanation and check-in history**
   - Who: Carbon (2.70/2.71 release notes).
   - Why: trust. Lifters hate black boxes and will compare with their own spreadsheet.
   - How: render the inputs of the check-in: average intake, trend weight change, implied surplus/deficit, prior vs new estimate, which days were excluded.

3. **Training-day aware targets via openGym**
   - Who: Carbon and MacroFactor support per-day calorie distribution (unverified detail in-app); nobody links it to the actual workout log.
   - Why: openGym already knows which days are training days. Higher carbs on leg day, lower on rest days, same weekly total.
   - How: weekly budget = 7 × daily target; distribute by a per-day weight (e.g. training 1.1, rest 0.93) read from openGym's planned week (openGym MCP already exposes `get_week_plan`). Protein constant, shift carbs.

4. **The editable "Plate" for AI logging, mapped to real foods**
   - Who: MacroFactor AI (https://macrofactor.com/ai-food-logging/).
   - Why: the NIH study shows pure LLM estimates run low. Matching to database foods and letting the user fix grams keeps numbers honest.
   - How: Ollama (gemma3:4b) returns JSON `[{name, grams_guess, confidence}]`; each item is searched against local DB (FDC/Swiss/OFF), the user confirms. Add a forced "added fat?" chip (oil, butter, sauce) because that is where photos fail.

5. **Recurring supplement stacks with timing**
   - Who: nobody does it well; Cronometer users keep asking (https://forums.cronometer.com/discussion/comment/11441/).
   - Why: lifters take creatine, whey, vitamin D, caffeine pre-workout on a schedule. A one-tap "took my morning stack" is a daily habit hook.
   - How: `supplement_stack` with items, dose, unit (mg/mcg/IU/g), schedule (daily, training days from openGym, custom), reminder. Logging writes normal intake rows so micros count. Seed from NIH DSLD (CC0).

6. **Count our own taps with the Food Logging Speed Index**
   - Who: MacroFactor published the methodology (https://macrofactor.com/fastest-food-logger/).
   - Why: logging speed decides whether people stick with any tracker.
   - How: add the four use cases (search, multi-add, scan, quick add) as Playwright e2e flows that count clicks; fail CI when a change adds actions. Targets: ≤10/6/6/4.

7. **Label scanner for custom foods**
   - Who: MacroFactor 5.8.3, SnapCalorie, Carbon.
   - Why: Swiss supermarket products are often missing or incomplete on OFF; scanning the nutrition table is faster than typing 8 numbers.
   - How: photo to Ollama vision model with a strict JSON schema (per 100 g fields), then a review form; optionally offer "send to Open Food Facts" with the photo (contribution back, see licensing).

8. **Recipe import from URL (and from Mealie)**
   - Who: Cronometer Gold importer, MyFitnessPal importer, Mealie scraper (https://mealie.io/).
   - Why: meal prep is how lifters eat; one batch recipe, weighed once, logged all week.
   - How: parse schema.org `Recipe` JSON-LD from the page; map each ingredient line to a food with the same matcher as AI logging; support "total cooked weight" so portions are logged in grams of the finished dish. Nested recipes allowed (sauce inside bowl). Optional Mealie API connector.

9. **Watch and widget quick-log with voice**
   - Who: MacroFactor Watch (eight workflows, voice AI), MFP Wear OS tile, FatSecret complications, MacroFactor widgets with 56 selectable nutrients.
   - Why: protein remaining is the number lifters check most, ideally without opening an app.
   - How: as a PWA first, a "today" endpoint + home screen shortcut; later, when wrapped with Capacitor like openGym, native widgets showing kcal and protein left. Voice: Web Speech API text into the same AI parser.

10. **Professional / coach sharing**
    - Who: fatsecret Professional (free for the professional).
    - Why: many lifters have an online coach who wants their diary. Self-hosted instances often have a "coach" user already.
    - How: read-only share link or a role on the instance that can see another user's diary and check-ins; reuse openGym's invite system.

Honourable mentions: Repeat Items / copy yesterday (Cronometer Gold), Nutri-Score/NOVA display from OFF data (free, already in the API), GLP-1 medication tracking (MFP, growing audience), lock-screen widgets.

---

## 5. Adaptive expenditure algorithm

### 5.1 What MacroFactor says publicly

- Principle: body mass change reflects stored energy change, so `expenditure = intake - stored energy change`. Fully deterministic, no machine learning. https://macrofactor.com/macrofactors-algorithms-and-core-philosophy/
- Trend weight: a moving average over a long window that weights recent days more; short swings (sodium, glycogen, gut content, menstrual water) are noise, deviations sustained for about 4 to 5 days start to move the trend. Same page.
- Start: a custom BMR equation times activity multipliers (daily life and exercise separately). The estimate holds a few days, starts moving after about a week and stabilises after 14 to 30 days. Same page.
- Weekly check-in: goal rate is set as % of body weight per week and converted to a surplus/deficit added to the current expenditure. Each week is self-contained (no "catch up" for overeating). Target changes are smoothed: an implied 500 kcal drop may show up as 200 to 300 kcal over three weeks; after 3 to 4 weeks of consistent data it moves more. https://help.macrofactorapp.com/en/articles/222-how-does-macrofactor-make-adjustments-for-a-weight-gain-or-weight-loss-goal
- Data requirement: nutrition logged at least 4 of 7 days and weight at least once per 7 days for an update. Same help article. V3 only pauses when more than 3 of 7 nutrition days are missing, and estimates intake on unlogged days (average error ~13%). https://macrofactor.com/expenditure-v3/
- Energy density: V3 uses mirrored assumptions for gain and loss (V1/V2 had a gain/loss asymmetry that biased expenditure up by ~80 kcal/day in simulation). Reference densities: fat ~9,440 kcal/kg, lean tissue ~1,816 kcal/kg; the "3500 kcal per lb" rule (~7,700 kcal/kg) implies ~78% fat / 22% lean. Same V3 article.
- Stability: V3 day-to-day changes are ~35% smaller than V2 and turn-arounds are seen ~3 days sooner. Average daily expenditure change after day 30 is about 7.3 kcal. https://macrofactor.com/expenditure-v3/ , https://macrofactor.com/expenditure-modifiers/
- Modifiers: "Step-Informed Updates" blends step counts in gradually (not a daily kcal offset). "Predictive Goal Adjustment" moves the estimate by 4 × the intended weekly rate (% BW/week) when the goal changes: a 1%/week loss goal means about 4% lower expenditure. Median 100-day error ~89 to 108 kcal. https://macrofactor.com/expenditure-modifiers/
- The exact smoothing constants and windows are not public ("secret sauce"). What follows is our own design using public building blocks.

### 5.2 Public building blocks

- Hacker's Diet trend (John Walker): `T[n] = T[n-1] + 0.1 × (W[n] - T[n-1])`, an exponentially smoothed average with 10% smoothing, lagging roughly like a 20-day simple moving average. https://fourmilab.ch/hackdiet/www/subsubsection1_2_4_0_4_3.html , https://fourmilab.ch/hackdiet/www/subsection1_4_1_0_8.html
- Mifflin-St Jeor BMR (kcal/day): men `10·kg + 6.25·cm − 5·age + 5`, women `10·kg + 6.25·cm − 5·age − 161`. Multiply by an activity factor (1.2 sedentary, 1.375 light, 1.55 moderate, 1.725 very active) for the prior.
- Energy density: 7,700 kcal/kg (3,500 kcal/lb) as the default. Use the same constant for gain and loss (MacroFactor V3 found asymmetry biases results).

### 5.3 Our formula sketch

Inputs per day d: `weightKg[d]` (optional), `intakeKcal[d]` (optional), `complete[d]` (user marked the day as fully logged, or auto: at least 2 meals logged and kcal > 40% of target).

1. **Trend weight (EWMA with gap handling)**
   - α = 0.1 per day. For a gap of Δ days since the last weigh-in: `αeff = 1 − (1 − α)^Δ`, `T = T + αeff × (W − T)`. Days without weigh-ins carry T forward.
   - Optional outlier guard: clamp `W − T` to ±2.5% of T before applying (water whoosh, travel).
2. **Weight slope**
   - Ordinary least-squares slope of trend T over the last N = 21 days (kg/day). Using the slope of the trend (rather than first minus last) further damps noise.
3. **Average intake**
   - Mean kcal over days in the same window with `complete[d] = true`. Require at least 4 complete days in each 7-day block, otherwise skip the update and keep the last value (matches MacroFactor's public rule). Unlogged days are not assumed to be zero.
4. **Observed expenditure**
   - `TDEEobs = meanIntake − slope × 7700`.
5. **Blend with previous estimate (Kalman-like gain)**
   - `TDEE[d] = TDEE[d−1] + k × (TDEEobs − TDEE[d−1])` with k = 0.05 to 0.1 per day. k can grow with data confidence: `k = 0.1 × min(1, completeDays / 14)`. Clamp daily change to ±1% of TDEE (MacroFactor averages ~7 kcal/day once settled).
6. **Prior and goal adjustment**
   - Day 0: `TDEE = Mifflin × activity`. On goal change: `TDEE ×= 1 + 4 × rateFracPerWeek` (rate negative for loss, e.g. −0.01 → ×0.96), following MacroFactor's published Predictive Goal Adjustment.
7. **Weekly targets**
   - `targetKcal = TDEE + rateFracPerWeek × trendKg × 7700 / 7`.
   - Smooth the target too: move at most ~50% of the gap per check-in (MacroFactor shows 500 kcal implied drops arriving as 200 to 300 over three weeks).
   - Protein first (e.g. 1.6 to 2.2 g/kg, or g per kg lean mass), fat floor (e.g. 0.6 g/kg), carbs take the rest. 4/4/9 kcal/g.

### 5.4 TypeScript sketch

```ts
type Day = { date: string; weightKg?: number; intakeKcal?: number; complete?: boolean };
type Profile = { sex: 'm' | 'f'; age: number; heightCm: number; activity: number };
type State = { trendKg: number; tdee: number; lastWeighDay: number };

const KCAL_PER_KG = 7700;
const ALPHA = 0.1;
const WINDOW = 21;

export function mifflin(p: Profile, kg: number): number {
  const base = 10 * kg + 6.25 * p.heightCm - 5 * p.age;
  return (p.sex === 'm' ? base + 5 : base - 161) * p.activity;
}

function slope(ys: number[]): number {            // OLS slope, x = 0..n-1
  const n = ys.length; if (n < 2) return 0;
  const mx = (n - 1) / 2, my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  ys.forEach((y, x) => { num += (x - mx) * (y - my); den += (x - mx) ** 2; });
  return num / den;                                 // kg per day
}

export function runExpenditure(days: Day[], p: Profile, startKg: number) {
  const s: State = { trendKg: startKg, tdee: mifflin(p, startKg), lastWeighDay: 0 };
  const trend: number[] = [];
  const out: { date: string; trendKg: number; tdee: number; updated: boolean }[] = [];

  days.forEach((d, i) => {
    if (d.weightKg != null) {
      const gap = Math.max(1, i - s.lastWeighDay);
      const a = 1 - Math.pow(1 - ALPHA, gap);
      const dev = Math.max(-0.025 * s.trendKg, Math.min(0.025 * s.trendKg, d.weightKg - s.trendKg));
      s.trendKg += a * dev;
      s.lastWeighDay = i;
    }
    trend.push(s.trendKg);

    const win = days.slice(Math.max(0, i - WINDOW + 1), i + 1);
    const logged = win.filter(x => x.complete && x.intakeKcal != null);
    const lastWeek = days.slice(Math.max(0, i - 6), i + 1).filter(x => x.complete).length;
    let updated = false;
    if (win.length >= 7 && lastWeek >= 4 && logged.length >= 7) {
      const meanIntake = logged.reduce((a, x) => a + x.intakeKcal!, 0) / logged.length;
      const obs = meanIntake - slope(trend.slice(-win.length)) * KCAL_PER_KG;
      const k = 0.1 * Math.min(1, logged.length / 14);
      const step = Math.max(-0.01 * s.tdee, Math.min(0.01 * s.tdee, k * (obs - s.tdee)));
      s.tdee += step;
      updated = true;
    }
    out.push({ date: d.date, trendKg: s.trendKg, tdee: Math.round(s.tdee), updated });
  });
  return out;
}

export function weeklyTarget(tdee: number, trendKg: number, ratePerWeek: number, prevTarget?: number) {
  const raw = tdee + (ratePerWeek * trendKg * KCAL_PER_KG) / 7;   // ratePerWeek e.g. -0.005
  return prevTarget == null ? Math.round(raw) : Math.round(prevTarget + 0.5 * (raw - prevTarget));
}
```

Implementation notes:

- Compute nightly on the server from the stored diary and openGym/openNutrition weigh-ins; store the per-day output so charts and the check-in card are cheap.
- Validate against simulated data (true TDEE 2,500, ±1 kg daily noise, 50% missing days) like MacroFactor's V3 article does; aim for a stable estimate within ~100 kcal after 30 days.
- Creatine starts, big carb/fibre changes and holidays cause weeks of bad updates (MacroFactor admits this). Offer "pause check-ins" and "ignore this weigh-in".
- Steps (Health Connect / HealthKit) can be added later as a small prior shift, never as a daily kcal add-on.

---

## 6. Licensing note on food data sources (not legal advice)

- **Open Food Facts**: database under ODbL 1.0, individual contents under DbCL 1.0, product photos under CC BY-SA 3.0 (photos may still carry trademark/design rights). Attribution required with a link to openfoodfacts.org or the product page; derivative databases must be shared under the same terms. https://world.openfoodfacts.org/terms-of-use
  - Practical meaning for openNutrition: a local cache of OFF products, possibly enriched by users, is a derivative database. If an instance is "publicly used" (open to others, like a public openGym-style instance), the ODbL share-alike obligation applies to that derivative database: offer it under ODbL (e.g. a dump endpoint) or keep user edits flowing back to OFF. Keep OFF-derived rows in their own table with a `source = 'off'` column so private custom foods and diaries stay out of the derivative database (ODbL treats an independent database alongside as a collective database). A user's diary built with OFF numbers is a "produced work": it only needs the attribution notice.
  - AGPL of the app code and ODbL of the data are independent and compatible; ship an attribution line in the UI and in exports.
  - Contributions back must come from the physical label or the user's own photo, never copied from another database. Same terms page.
  - API etiquette: custom `User-Agent: openNutrition/x.y (contact)`, 15 product reads/min and 10 searches/min per IP, no search-as-you-type against the API, use daily JSONL/CSV dumps for anything heavier. A self-hosted server proxies for all its users, so it hits these limits faster than a phone app: cache aggressively and consider a local dump. https://openfoodfacts.github.io/openfoodfacts-server/api/
- **USDA FoodData Central**: public domain, CC0 1.0; attribution requested, not required. API limit 1,000 requests/hour/IP (DEMO_KEY 30/hour). Best source for generic foods; bundle SR Legacy + Foundation as a local import. https://fdc.nal.usda.gov/api-guide/
- **Swiss Food Composition Database (FSVO/BLV, naehrwertdaten.ch)**: free download, commercial use and use in nutrition apps explicitly allowed, only condition is acknowledging the source. Current file is version 7.1 (xlsx, plus API docs), page dated 15 July 2026. opendata.swiss lists it as "terms_by" (reference required). Fits an AGPL app; show "Source: Swiss Food Composition Database, FSVO" on those foods. https://naehrwertdaten.ch/en/downloads/ , https://ckan.opendata.swiss/fr/dataset/naehrwerte_lebensmittel/resource/9c445fda-b4e5-46f4-9e85-151a3fd55d2c
- **NIH Dietary Supplement Label Database (DSLD)**: the Label API metadata states CC0 1.0. Data is what manufacturers print on labels and is not verified by NIH, so present it as "label claim". Good seed for supplement stacks (US-centric products). https://dsldapi.od.nih.gov/sitemap.xml , https://ods.od.nih.gov/Research/Dietary_Supplement_Label_Database/
- **Others seen in open-source trackers**: German BLS is used under CC BY 4.0 by OpenNutriTracker (https://github.com/simonoppowa/OpenNutriTracker); French ANSES-CIQUAL is open data used by Waistline's community DB (https://github.com/davidhealey/waistline). Both are attribution-only and usable.
- **Avoid**: FatSecret, Nutritionix, Edamam and similar commercial APIs (paid, restrictive caching terms, incompatible with a free self-hosted app), and scraping MyFitnessPal/Cronometer databases. Cronometer's own export already strips gram weights for licensing reasons, which shows how restrictive commercial DB licences are.

### Health platform writes (for later, once wrapped natively)

- Android Health Connect: `NutritionRecord` (start/end time, `name`, `mealType`, energy and ~40 macro and micronutrient fields as Mass), needs the WRITE_NUTRITION permission. https://developer.android.com/reference/kotlin/androidx/health/connect/client/records/NutritionRecord
- Apple HealthKit: dietary quantity types (`dietaryEnergyConsumed`, `dietaryProtein`, etc.) optionally grouped in a `food` correlation. Lifesum and MacroFactor write these, so users will expect it.
- A pure PWA cannot write to either; this needs the same Capacitor shell openGym uses.

### Import formats worth supporting first

- MyFitnessPal web export: CSV rows per date and meal (Breakfast/Lunch/Dinner/Snacks) with Calories, Fat, Carbs, Protein, Cholesterol, Sodium, Sugar, Fiber columns. Header names vary by export path, so parse by fuzzy header match. https://pypi.org/project/myfitnesspal-converter , https://nowsci.com/archive01/myfitnesspal-export-tool/index.html
- Cronometer: `servings` (one row per logged food with amount, unit and all nutrients), `daily nutrition` (one row per day), `biometrics` (weight etc.), `exercises`, `notes`. https://github.com/jrmycanady/cronometer-export/blob/main/README.md
- Import the weight history too: it lets the expenditure algorithm start with a calibrated estimate instead of the Mifflin prior.
