// "Plan this day for me": a whole day built from meals this person really ate in the last two months,
// one per open meal, picked so the day lands on what is left of the energy target with enough
// protein, then every portion scaled by the same factor (at most a quarter up or down) and rounded
// to something you can weigh. No new foods, no guessing tastes: your breakfasts, your lunches.
import { and, asc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { diaryEntries } from "@/db/schema";
import { HttpError } from "@/server/http";
import type { User } from "@/server/session";
import { targetHistory, targetsOn } from "../account/service";
import { dayTargetsResolver } from "../account/dayTargets";
import {
  computeEntry,
  DRINKS_SLOT,
  nextPosition,
  type DiaryEntry,
} from "./service";

const LOOK_BACK = 60;
const PER_SLOT = 6;
const MAX_SCALE = 1.25;
const MIN_SCALE = 0.75;

export const autoplanSchema = z.object({
  date: z.iso.date(),
  variant: z.coerce.number().int().min(0).max(50).default(0),
  /** the client's own date; the server's UTC day is a different one around midnight */
  today: z.iso.date().optional(),
});

interface Meal {
  slot: string;
  fromDate: string;
  items: DiaryEntry[];
  energy: number;
  protein: number;
  count: number;
}

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(iso + "T12:00:00Z") + n * 86_400_000)
    .toISOString()
    .slice(0, 10);
const round = (amount: number, unit: string) =>
  unit === "g" || unit === "ml"
    ? Math.max(5, Math.round(amount / 5) * 5)
    : Math.max(0.5, Math.round(amount * 2) / 2);

/** Meals eaten per slot, the same meal counted once with how often it was eaten. */
function candidates(entries: DiaryEntry[]) {
  const byMeal = new Map<string, DiaryEntry[]>();
  for (const e of entries) {
    if (e.mealSlot === DRINKS_SLOT) continue;
    const k = `${e.date}|${e.mealSlot}`;
    byMeal.set(k, [...(byMeal.get(k) ?? []), e]);
  }
  const bySlot = new Map<string, Map<string, Meal>>();
  const daysWith = new Map<string, Set<string>>();
  for (const [k, items] of byMeal) {
    const [date, slot] = k.split("|");
    daysWith.set(slot, (daysWith.get(slot) ?? new Set()).add(date));
    // a meal with something of unknown energy cannot be planned with
    if (items.some((i) => i.nutrients.energy === undefined)) continue;
    const energy = items.reduce((a, i) => a + (i.nutrients.energy ?? 0), 0);
    if (energy < 80) continue;
    const same = items
      .map((i) => i.foodId ?? i.recipeId ?? i.name)
      .sort()
      .join("+");
    const slotMeals = bySlot.get(slot) ?? new Map<string, Meal>();
    const had = slotMeals.get(same);
    // keep the most recent version of a meal, count every time it was eaten
    if (!had || had.fromDate < date)
      slotMeals.set(same, {
        slot,
        fromDate: date,
        items,
        energy,
        protein: items.reduce((a, i) => a + (i.nutrients.protein ?? 0), 0),
        count: (had?.count ?? 0) + 1,
      });
    else had.count++;
    bySlot.set(slot, slotMeals);
  }
  return { bySlot, daysWith };
}

export async function planDay(
  db: Db,
  user: User,
  date: string,
  variant: number,
  today: string,
) {
  if (date < addDays(today, -1) || date > addDays(today, 8))
    throw new HttpError(
      400,
      "invalid_date",
      "Plans are for today and the next week",
    );
  const history = await targetHistory(db, user.id);
  const target = (await dayTargetsResolver(db, user))(
    targetsOn(history, date),
    date,
  ).targets;
  if (!target?.energy)
    throw new HttpError(409, "no_target", "Set an energy target first");
  const past = await db
    .select()
    .from(diaryEntries)
    .where(
      and(
        eq(diaryEntries.userId, user.id),
        gte(diaryEntries.date, addDays(today, -LOOK_BACK)),
        lte(diaryEntries.date, addDays(today, -1)),
      ),
    )
    .orderBy(asc(diaryEntries.date), asc(diaryEntries.position));
  const already = await db
    .select()
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, user.id), eq(diaryEntries.date, date)));
  const eaten = already.reduce(
    (a, e) => ({
      energy: a.energy + (e.nutrients.energy ?? 0),
      protein: a.protein + (e.nutrients.protein ?? 0),
    }),
    { energy: 0, protein: 0 },
  );
  const left = {
    energy: target.energy - eaten.energy,
    protein: Math.max(0, (target.protein ?? 0) - eaten.protein),
  };
  const taken = new Set(already.map((e) => e.mealSlot));
  const { bySlot, daysWith } = candidates(past);
  const loggedDays = new Set(past.map((e) => e.date)).size;
  const slots = user.settings.mealSlots
    .map((s) => s.id)
    .filter((s) => !taken.has(s) && bySlot.has(s));
  if (left.energy < 150 || !slots.length)
    return {
      plan: null,
      left,
      reason: !slots.length ? ("no_meals" as const) : ("full" as const),
    };

  // keep the search small whatever the number of meals: at most about 4,000 days to score
  const perSlot = Math.max(
    1,
    Math.min(PER_SLOT, Math.floor(4000 ** (1 / slots.length)) - 1),
  );
  const options = slots.map((s) =>
    [...bySlot.get(s)!.values()]
      .sort((a, b) => b.count - a.count || b.fromDate.localeCompare(a.fromDate))
      .slice(0, perSlot),
  );
  // how much a skipped meal costs: a slot eaten every day should not go missing
  const usage = slots.map(
    (s) => (daysWith.get(s)?.size ?? 0) / Math.max(1, loggedDays),
  );
  const combos: { picks: (Meal | null)[]; score: number; scale: number }[] = [];
  const walk = (i: number, picks: (Meal | null)[]) => {
    if (i === slots.length) {
      const chosen = picks.filter((p): p is Meal => p !== null);
      if (!chosen.length) return;
      const energy = chosen.reduce((a, m) => a + m.energy, 0);
      const protein = chosen.reduce((a, m) => a + m.protein, 0);
      const scale = Math.min(
        MAX_SCALE,
        Math.max(MIN_SCALE, left.energy / energy),
      );
      const energyErr = Math.abs(scale * energy - left.energy) / left.energy;
      const proteinErr = left.protein
        ? Math.max(0, left.protein - scale * protein) / left.protein
        : 0;
      const skipped = picks.reduce((a, p, j) => a + (p ? 0 : usage[j]), 0);
      const habit = chosen.reduce((a, m) => a + Math.log(1 + m.count), 0);
      combos.push({
        picks: [...picks],
        scale,
        score:
          energyErr +
          0.5 * proteinErr +
          0.3 * skipped +
          0.04 * Math.abs(1 - scale) -
          0.01 * habit,
      });
      return;
    }
    for (const m of options[i]) walk(i + 1, [...picks, m]);
    walk(i + 1, [...picks, null]);
  };
  walk(0, []);
  combos.sort((a, b) => a.score - b.score);
  // other good days to shuffle through, each different from the ones before
  const good = combos
    .filter((c) => c.score <= combos[0].score + 0.2)
    .slice(0, 12);
  const pick = good[variant % good.length];

  const meals = pick.picks
    .filter((m): m is Meal => m !== null)
    .map((m) => ({
      slot: m.slot,
      fromDate: m.fromDate,
      times: m.count,
      items: m.items.map((e) => {
        const amount = round(e.amount * pick.scale, e.unit);
        return {
          source: e,
          amount,
          unit: e.unit,
          name: e.name,
          ...computeEntry(e.snapshot, amount, e.unit),
        };
      }),
    }));
  const totals = meals
    .flatMap((m) => m.items)
    .reduce(
      (a, i) => ({
        energy: a.energy + (i.nutrients.energy ?? 0),
        protein: a.protein + (i.nutrients.protein ?? 0),
        carbohydrate: a.carbohydrate + (i.nutrients.carbohydrate ?? 0),
        fat: a.fat + (i.nutrients.fat ?? 0),
      }),
      { energy: 0, protein: 0, carbohydrate: 0, fat: 0 },
    );
  // what the portions really changed by after rounding (a "1 serving" stays one serving)
  const before = pick.picks.reduce((a, m) => a + (m?.energy ?? 0), 0);
  return {
    plan: {
      meals,
      totals,
      scale: Math.round((totals.energy / before) * 100) / 100,
      variants: good.length,
    },
    left,
    reason: null,
  };
}

/** What the client sees: no snapshots, just what will be logged. */
export function planDto(r: Awaited<ReturnType<typeof planDay>>) {
  return {
    left: r.left,
    reason: r.reason,
    plan: r.plan && {
      ...r.plan,
      meals: r.plan.meals.map((m) => ({
        ...m,
        items: m.items.map(
          ({
            source: _s,
            nutrientFlags: _f,
            equivalentQuantity: _q,
            equivalentUnit: _u,
            ...i
          }) => i,
        ),
      })),
    },
  };
}

/** Log the plan (the same one the preview showed, it is deterministic for the same data). */
export async function applyPlan(
  db: Db,
  user: User,
  date: string,
  variant: number,
  today: string,
) {
  const r = await planDay(db, user, date, variant, today);
  if (!r.plan)
    throw new HttpError(
      409,
      r.reason ?? "nothing_to_plan",
      "Nothing to plan for this day",
    );
  const plan = r.plan;
  // all of the day or none of it
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db;
    const out: DiaryEntry[] = [];
    for (const m of plan.meals) {
      for (const i of m.items) {
        // a copy of the food, not of that day's photo or note
        const {
          id: _i,
          createdAt: _c,
          updatedAt: _u,
          importId: _m,
          aiAnalysisId: _a,
          note: _n,
          ...rest
        } = i.source;
        const [row] = await tx
          .insert(diaryEntries)
          .values({
            ...rest,
            date,
            mealSlot: m.slot,
            position: await nextPosition(tx, user.id, date, m.slot),
            sourceKind: "copy",
            amount: i.amount,
            nutrients: i.nutrients,
            nutrientFlags: i.nutrientFlags,
            equivalentQuantity: i.equivalentQuantity,
            equivalentUnit: i.equivalentUnit,
          })
          .returning();
        out.push(row);
      }
    }
    return out;
  });
}
