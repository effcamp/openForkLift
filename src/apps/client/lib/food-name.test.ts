// The short names, on names of the catalogues and then on all of them.
import { readFileSync, readdirSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { listNames, loggedText, shortName, type Named } from './food-name.ts'
import type { Names } from './food-names.ts'

const usda = (name: string): Named => ({ name, brand: null, source: 'usda' })
const none: Names = new Map()
const texts = (...names: string[]) => listNames(names.map(usda), none).map(n => n.text)

// How many letters fit was measured in the app at 360 px.
describe('what is said once it is logged', () => {
  const LONG = 'Greek style yoghurt with honey and walnuts, large family pot'
  it('leaves a name alone that fits', () => {
    expect(loggedText('Usual breakfast', 'Dinner')).toBe('Logged Usual breakfast · Dinner')
    expect(loggedText('Skyr')).toBe('Logged Skyr')
  })
  it('cuts a long one, and never the meal it went into', () => {
    expect(loggedText(LONG, 'Breakfast')).toBe('Logged Greek style yog… · Breakfast')
    expect(loggedText(LONG)).toBe('Logged Greek style yoghurt with ho…')
    expect(loggedText(LONG, 'Breakfast', true)).toBe('Logged Greek style yoghurt with honey and… · Breakfast')
    expect(loggedText(LONG, 'Second breakfast at work')).toBe('Logged Greek style… · Second break…')
  })
  it('never cuts an emoji in half', () => {
    for (let n = 1; n < 40; n++) expect(loggedText('a'.repeat(n) + '🥣'.repeat(20)).isWellFormed()).toBe(true)
  })
  it('counts capitals as wider', () => {
    expect(loggedText(LONG.toUpperCase(), 'Breakfast').length).toBeLessThan(loggedText(LONG, 'Breakfast').length)
  })
})

describe('one name', () => {
  it.each([
    ['Chicken, broiler or fryers, breast, skinless, boneless, meat only, cooked, grilled', 'Chicken breast, grilled'],
    ['Chicken, broilers or fryers, thigh, meat and skin, raw', 'Chicken thigh, with skin, raw'],
    ['Beef, ground, 90% lean meat / 10% fat, patty, cooked, broiled', 'Beef, ground, 10% fat, patty, broiled'],
    [
      'Beef, loin, tenderloin steak, boneless, separable lean only, trimmed to 0" fat, choice, raw',
      'Beef tenderloin steak, lean only, raw'
    ],
    ['Pork, fresh, loin, whole, separable lean and fat, raw', 'Pork loin, whole, with fat, raw'],
    ['Fish, salmon, Atlantic, farmed, cooked, dry heat', 'Salmon, Atlantic, farmed, cooked'],
    ['Nuts, almonds', 'Almonds'],
    ['Beans, black, mature seeds, cooked, boiled, with salt', 'Beans, black, boiled, with salt'],
    ['Milk, reduced fat, fluid, 2% milkfat, with added vitamin A and vitamin D', 'Milk, reduced fat, 2% milkfat'],
    ['Chicken breast, NS as to cooking method, skin not eaten', 'Chicken breast, cooked'],
    ['Broccoli, raw', 'Broccoli, raw'],
    ['Chicken breast, fried, coated, skin / coating not eaten, from raw', 'Chicken breast, fried, coated, no coating'],
    // only the fat, or the marrow: another food than the meat
    ['Turkey, all classes, skin and separable fat only, roasted', 'Turkey … skin and separable fat only, roasted'],
    ['Game meat, Indigenous, caribou (reindeer), bone marrow, raw', 'Indigenous … bone marrow, raw'],
    // too long still: the middle goes, a state and its "not" do not
    ['Frozen entree, pasta, chicken and vegetables,  Alfredo sauce, heated', 'Frozen entree, pasta … heated'],
    [
      'Fruit flavored drink, with high vitamin C, powdered, not reconstituted',
      'Fruit flavored drink … powdered, not reconstituted'
    ],
    [
      'Pork, cured, ham with natural juices, whole, boneless, separable lean only, heated, roasted',
      'Pork, cured, ham … heated, roasted'
    ]
  ])('%s', (full, short) => {
    expect(shortName(usda(full), none)).toBe(short)
  })

  it('leaves your own foods and brands as they were named', () => {
    const name = 'Chicken, breast, boneless, skinless, raw'
    expect(shortName({ name, source: 'user' }, none)).toBe(name)
    expect(shortName({ name, source: 'usda', brand: 'Acme' }, none)).toBe(name)
    expect(shortName({ name, source: 'off' }, none)).toBe(name)
  })
})

describe('the names of a list', () => {
  it('say again what tells two foods apart', () => {
    expect(
      texts(
        'Beef, round, top round roast, boneless, separable lean only, trimmed to 0" fat, choice, raw',
        'Beef, round, top round roast, boneless, separable lean only, trimmed to 0" fat, select, raw',
        'Chicken, broiler or fryers, breast, skinless, boneless, meat only, raw',
        'Chicken, breast, boneless, skinless, raw'
      )
    ).toEqual([
      'Beef top round roast, lean only, choice, raw',
      'Beef top round roast, lean only, select, raw',
      'Chicken breast, meat only, raw',
      'Chicken breast, raw'
    ])
  })

  it('tell two apart that differ in what "…" took', () => {
    expect(
      texts(
        'Margarine, tub, non-hydrogenated, canola oil (includes some sunflower oil)',
        'Margarine, tub, non-hydrogenated, canola oil (includes some sunflower oil), unsalted'
      )
    ).toEqual(['Margarine, tub, non-hydrogenated …', 'Margarine, tub, non-hydrogenated … unsalted'])
  })

  it('are the same for a food that is there twice', () => {
    const name = 'Chicken, breast, boneless, skinless, raw'
    expect(texts(name, name)).toEqual(['Chicken breast, raw', 'Chicken breast, raw'])
  })

  it('cut off a given name at two lines, but not two that start the same', () => {
    const own = (name: string): Named => ({ name, source: 'user' })
    const bread = 'Sourdough bread from the bakery on the corner, '
    const folds = listNames([own('My granola'), own(bread + 'dark'), own(bread + 'light'), usda('Broccoli, raw')], none)
    expect(folds.map(n => n.fold)).toEqual([true, false, false, false])
  })
})

describe('the name this person gave a food', () => {
  const called = (...of: [id: string, ...names: string[]][]): Names =>
    new Map(of.map(([id, ...names]) => [id, { names, name: '', brand: null }]))
  const salted = { id: 'a', ...usda('Butter, salted') }
  const plain = { id: 'b', ...usda('Butter, without salt') }

  it('is shown as it was written, the first of several, with the real one beside it', () => {
    const own = called(['a', 'my butter, the good one', 'beurre'])
    expect(shortName(salted, own)).toBe('my butter, the good one')
    expect(listNames([salted, plain], own)).toEqual([
      { text: 'my butter, the good one', fold: true, real: 'Butter, salted', alike: false },
      { text: 'Butter', fold: false }
    ])
  })
  it('says that two foods have the same one', () => {
    const own = called(['a', 'Butter'], ['b', 'butter'])
    expect(listNames([salted, plain, salted], own).map(n => [n.text, n.real, n.alike])).toEqual([
      ['Butter', 'Butter, salted', true],
      ['butter', 'Butter', true],
      ['Butter', 'Butter, salted', true]
    ])
    // the same food twice is no other food
    expect(listNames([salted, salted], own).map(n => n.alike)).toEqual([false, false])
  })
  it('says no real name where it is the same', () => {
    expect(listNames([salted], called(['a', 'butter salted']))[0]).not.toHaveProperty('real')
  })
})

describe('every food of the catalogues', () => {
  const dir = new URL('../../../../catalogue/foods/', import.meta.url)
  const all = readdirSync(dir)
    .filter(f => f.endsWith('.ndjson.gz'))
    .flatMap(f =>
      gunzipSync(readFileSync(new URL(f, dir)))
        .toString()
        .trim()
        .split('\n')
        .slice(1)
    )
    .map(l => (JSON.parse(l) as { name: string }).name)
  const short = new Map(all.map(n => [n, shortName(usda(n), none)]))

  it('says whether it is raw, cooked, dry, canned or frozen', () => {
    // how it was cooked says that it was; "from raw" is about something else
    const cooked =
      /cooked|roasted|grilled|broiled|braised|boiled|fried|stewed|baked|steamed|simmered|microwaved|poached|scrambled/i
    const lost = [...short].filter(([full, s]) => {
      const told = full.replace(/fresh or frozen|from raw|dry heat|\(.*?\)/gi, '')
      const words = told.match(/\b(not reconstituted|raw|uncooked|dry|dried|canned|frozen|unprepared|powder)\b/gi) ?? []
      return (
        words.some(w => !s.toLowerCase().includes(w.toLowerCase())) ||
        (/\bcooked\b/i.test(told) && !cooked.test(s)) ||
        (/\braw\b/i.test(s) && !/\braw\b/i.test(full))
      )
    })
    expect(lost).toEqual([])
  })

  it('nearly always fits on two lines, and never reads like another one', () => {
    expect([...short.values()].filter(s => s.length > 46).length / all.length).toBeLessThan(0.015)
    const names = [...new Map(all.map(n => [n.toLowerCase().replaceAll(/[\s,]+/g, ' '), n])).values()]
    const shown = listNames(names.map(usda), none).map(n =>
      n.text
        .toLowerCase()
        .replaceAll(/[ ,…]+/g, ' ')
        .trim()
    )
    const seen = new Set<string>()
    expect(shown.filter(s => seen.size === seen.add(s).size)).toEqual([])
  })
})
