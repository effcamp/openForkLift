# A food's own page: note, pictures, and a version of one's own

What was on a package, for when the package is gone: cookies in a tin, rice in a jar. Any food has the page
(`views/FoodDetails.tsx`), a catalogue food as well as one's own. *Details* in the sheet a food opens in leads there, from
the pantry, a list, a barcode or a day, and it goes back to where it was opened.

- **What the package said**: brand, servings, the whole package, barcode, ingredients, and the values per 100. What nobody
  knows is said to be not known, not left out.
- **A note** of up to 2,000 characters.
- **Pictures**, up to eight: the front, the label, how it is kept.
- **Names of one's own**, up to eight ([below](#names-of-ones-own)).

## "Correct it"

A catalogue food is shared, and the next import would overwrite a change to it. So putting one right makes a **version of
one's own** (`foods.copy_of`), and there is then still one food, with one set of numbers:

- Search, *Recent*, *Most often*, suggestions of duplicates and a scan of its barcode find the version and leave the original out.
- Everything that hung on the original moves to it in the same transaction (`moveFood` in
  `packages/food/modules/foods/version.ts`): note, pictures, own names, pantry, favourite, own portions, what a cup weighs, recipes, saved meals and which food a diary entry is
  about. A portion that keeps its name or its size keeps its id, so what was logged with it is found again.
- **What was logged keeps its numbers**: every entry has its own copy of them.
- Recipes and saved meals take the version's numbers from then on.
- What a phone still sends about the original (a favourite, an amount in the pantry, a note written without a connection) goes to the version.
- Correcting the original a second time, from a screen that was still open, changes the version there is.
- Deleting the version hands everything back. Recipes and saved meals keep the corrected numbers they had.

What the form does not show (vitamins, further portions) stays, and so does the last digit of a number nobody touched
(`bodyFromForm` in `lib/own-food.ts`). Its label can be photographed as for a new food.

An assistant can correct a food too (`packages/food/modules/foods/write.ts`), after showing the values and the recipes and
saved meals before and after. It gives only what changes; the rest stays, unless the values go from g to ml or back.

## What a cup of it weighs

Grams and ml of a food convert only by its density, and most labels don't say it. So the person says it once: "125 ml weighs 88 g",
read off a scale. After that g, ml, cups and spoons all work for that food.

- **Asked where it is needed**: in the amount sheet and under a recipe's ingredient, once a unit is picked that can't be worked out. Also a
  line on the food's page, where the answer is changed or forgotten.
- **It is the person's own** (`nutrition.volume_weights`), like their portions. The shared catalogue does not change. "Correct it"
  takes it along, and deleting the version gives it back.
- **One rule** (`packages/core/food-volume.ts`): the app, the API and what assistants use all call it. What comes out under 0.02 or over 3 g per ml is refused as a
  slip. An answer goes before the catalogue's density: somebody weighed it.
- **What was logged keeps its numbers**, as an entry has the density it was logged with. Undo after deleting one brings it back with them too. Recipes go by the answer there is now; when it is
  forgotten, they keep what they had.
- **Without a connection** it waits on the phone (`store/useFoodWeights.ts`), counts at once, and is sent before what is measured by it.
  Answers that only the server has are not known after a restart without a connection.
- A food whose values are per serving only is not asked about: it has neither grams nor ml to convert to.
- Forgetting an answer without a connection, after logging a cup by it that still waits, makes the server refuse that cup. It is then listed
  with what could not be saved.
- **No estimate from a similar food.** It was looked at and left out: names don't match reliably (brands, French names, dry against
  cooked), and beans weighed dry would be off by a third without looking wrong.

The sheet's numbers and the server's are two sums; both run `packages/contract/food/amount-cases.ts`.

## Names of one's own

"Chickpeas" for a can the catalogue only has as "Pois chiches". One field, *You call it*, on the food's page, with commas between the names;
an assistant can add and remove them too (`name_food`).

- **The first one is the name you see** (#619), wherever the food is named: the diary, also for what was logged before, the lists and the
  search, the amount sheet and its messages, the pantry, the shopping list, recipes, saved meals and the plan. The others only help to find it.
  It changes at once when a name is saved or removed, because nothing stores it: what is logged, sent, exported or shared has the real name.
  One helper decides (`shownName` in `lib/food-names.ts`, for a list `listNames` in `lib/food-name.ts`); no screen does it itself.
- **The real name stays to be read**: under the title of the food's page with its source, and on the second line in the lists, the pickers
  and the shopping list. The diary says it only when two foods of a meal have the same name. *You call it "garbanzos"* is said where the search
  matched another of the names than the one that shows.
- **What was typed wins**: a quick entry and a recipe's own line text stay as they were written.
- **A recipe made from a meal** is offered the own name of its main food as its name, in the field where it can be changed: once saved, that is
  the recipe's name, like any that was typed. It is the one place where an own name is written into something else.
- **Copied text has the real names** (the shopping list): it leaves the app, and another person may read it.
- **Assistants** get both: `name`, the real one, and `users_own_name`; `found_by_own_name` when another of the names matched.

- **Private.** They are in `nutrition.food_names`, by person. Nobody else sees them, finds a food by them or gets them in an answer,
  also when the food itself is there for every account.
- **What finds by them**: the search, the pantry, the picker of an ingredient, *describe your meal*, a pasted recipe, and an assistant's
  `search_foods`, `match_meal` and recipe lines. One rule for all (`packages/core/food-names.ts`): capitals, accents, punctuation and
  plurals tell nothing apart, in any script.
- **Ahead of the catalogue.** A food with the name comes before those that only the catalogue calls so, whatever was eaten. While typing, the beginning of a
  name is enough. A *line of text*, where the first food is taken, needs the whole name: "200 g chicken" is not the food called
  "chicken soup", nor is "200 g chicken (not soup)": what a line says after a comma or in brackets names nothing. It then goes before the rule that rice on a plate is cooked. Other words of the line have to be the food's own: "big chickpeas".
- **Two foods with the same name** are allowed. Both are listed, first the one eaten more in the last 120 days, then by the search's own order. A line of text takes the first; the field, the line itself and an
  assistant's answer name the other. Two that are the same product from two sources show as one, as always.
- **Merged foods.** Names of a food that was hidden as a duplicate rest, as its note does, until that is undone.
- **Limits**: 8 names of 60 letters per food, 1,000 foods with a name per person. A name has no comma and no line break. Two that differ only in
  capitals or accents are one.
- **Without a connection** they wait on the phone (`store/useFoodNames.ts`) as what a cup weighs does (both `store/perFood.ts`), and find what is on this phone at
  once. The field is only there once the names on the server are known, asked again as the page opens, and
  asked once more before a save is sent, also a late one: a name that came in meanwhile stays, and one that was taken away in the field goes.
  The server's last answer is kept on the phone too, with the account it belongs to, so the names are there after a restart without a connection
  and never for another account; a sign-out removes the copy.
- **No request of its own**: a screen asks for the names in one go with what else it asks (`useFoodNames`), and sheets, rows and messages only
  read what is there (`useShownNames`, `namesNow`).
- **Speed**: a person's names are few, so they are read whole and matched in code, and the catalogue's query is only told the ids. On 129,000 foods (the bundled ones and 113,000 made-up
  products, about a country of Open Food Facts), the middle of 15 searches each: "chickpeas" 18 ms before and 19 ms with 30 named foods, "chicken breast" 37 and 37, "milk" 183 and 186. With 1,000 named foods each search
  takes 5 to 12 ms longer.

## Pictures: how big, and where

A phone's photo is 12 to 50 megapixels. It is made small **on the phone, before anything is kept or sent**, and the
original goes nowhere. That also leaves out where it was taken.

Measured on a made-up label with print as small as labels have it, photographed so that it fills the picture:

| Long side | WebP quality | Size | Smallest print |
|---|---|---|---|
| 1200 px | 0.75 | 102 KB | soft |
| **1600 px** | **0.75** | **154 KB** | **readable** |
| 1600 px | 0.85 | 262 KB | readable |
| 2000 px | 0.75 | 278 KB | readable |
| the original | 12 / 50 MP | 4.9 / 19 MB | |

So 1600 px at 0.75, with a small one of 480 px (10 to 25 KB) for lists: **about 175 KB a picture**. Two hundred foods with two
pictures each are some 70 MB on the server, out of the 200 MB `MEDIA_QUOTA_MB` starts at, which workouts' photos share.

A label is read (OCR) from the photo as it was taken, and made small after.

**Opening a large photo** is what could run a phone out of memory. `openSmall` (`lib/photo-decode.ts`) has the browser's
`ImageDecoder` open it at an eighth, a quarter, ... of its size while it reads it: 76 MB for 50 megapixels instead of 270 MB, and
quicker (302 ms instead of 439). It turns the photo itself, by its EXIF, since decoders differ in whether they do; the eight ways were
compared with what Chromium shows. A photo of more than 52 megapixels is refused with a message, as everywhere.

**On the phone** the files are in the app's media store with those of workouts, marked as a food's. The ones looked at lately are
there without a connection. When the store is over 300 MB, those the server has and nobody looked at for longest go first,
and are fetched again when opened. One the server does not have yet is never removed.

**On the server** they are ordinary files of `/api/media`, with its limits and quota. The food tables say which are needed
(`pictureHashes`), and the sweep that removes files nobody names removes nothing while that is not known.

## Without a connection

Notes and pictures wait on the phone (`lib/food-details.ts`, `store/useFoodDetails.ts`), as the pantry's writes do, the files being sent
before the food is told of them. Saying one twice changes nothing. A later note takes the place of one that waits. A note can only be
written once the one on the server is known, so that none is overwritten unseen. Making a version of one's own needs
the server, as any food of one's own does.

Each write stands alone: one that cannot arrive holds up none of the others. **A full server** is said once, and the picture waits on
the phone until there is room. What the server will never take (a ninth picture, a food that is gone) is said and let go.

Android may close the app behind its camera. The next start opens the food's page again with the photo and the note as it was typed
(`lib/label-scan.ts`), and gives them to no other food.

*Reset everything* leaves notes and pictures alone, like everything under Food.

## Backup

`foodNotes`, `foodNames` and `foodPictures` are in the food export. The app's backup *with photos & videos* has the picture files too. Assistants
(MCP) can't read notes or pictures; of the names they get the one a food was found by, and all of a food's when they change them.
