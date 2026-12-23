# The pantry

What is at home: groceries, and snacks as much as ingredients. It exists to scan things once, while they are put
away, and find them again when they are eaten or cooked with. **Being in the pantry never counts as eaten.**

## What it is not

There is no stock: no amounts, no expiry dates, no shopping list. A product is in it once or not at all, so scanning
the same one twice changes nothing, and nothing has to be kept up to date after a meal.

## Three places

| A product is | Shown | How it gets there |
|---|---|---|
| at home | in the pantry (Food, Foods, Pantry), first in a search, in a recipe's ingredient picker | *Put away* (the scanner), *Add by name*, *Add to pantry* on a food |
| used up | in *Used up* at the end of the pantry, folded away | *Used up*, beside Undo after logging it, or in the food's sheet |
| not in it | nowhere | *Remove from the pantry*, or Undo of putting it away |

Used up keeps the product, because the box it came in is gone and what stood on it is still wanted. Scanning it
again, or one tap, puts it back.

A barcode nobody knows is kept as it is (*Not known yet*, on top). It becomes its food as soon as one with that code is there:
filled in from the pantry, added elsewhere, or found by a later lookup (`settle` in `packages/food/modules/foods/pantry.ts`).
One that could not be looked up, because there were too many lookups in the last minute (docs/FOOD_DATA.md), is not kept that way: the
server answers 429, and the write waits on the phone and is sent again. It holds up no other product.

## The scanner that stays open

`CodeScanner.scanMany` keeps `ScanActivity` open. `ScanRow` decides which reads count: a code read twice within a moment,
and not again until it was out of sight for 1.5 seconds. Each one goes to the page (`scanned`), which puts it in the pantry and
says what it is on the card under the camera (`card`); a button on the card comes back as `pressed`. All the rules and words are
in the page (`lib/put-away.ts`), so they are tested without a phone.

The camera never waits for an answer. A card changes only while it is the last one, so a slow lookup never covers the
product scanned after it; what it found is in the count, and in the pantry.

## Without a connection

A write is on a waiting list on the phone (`lib/food-pantry.ts`, `store/usePantry.ts`; each account has its own, [SYNC.md](SYNC.md#food-that-waits)) before it is sent, and leaves it
with the server's answer. It says what should be true ("this is at home"), not what to add, so sending it twice is
safe and needs no key. The last write about a product takes the place of earlier ones (used up comes after a put that waits, since
the server only keeps what it has heard of); writes about one product go in order, and two products don't
wait for each other, except behind something that already waits.

## Where it is stored

`nutrition.pantry_items`, on the server: a row per product and person, with the food, the barcode or both, and
`used_up_at`. It is in the food export. *Reset everything* leaves it alone, as it does everything under Food. Over MCP,
`search_foods` without words lists what is at home as `in_pantry`; assistants can only read it.
