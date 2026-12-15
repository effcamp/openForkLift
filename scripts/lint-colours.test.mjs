import assert from 'node:assert/strict'
import { test } from 'node:test'
import { colours } from './lint-colours.mjs'

void test('finds colours in CSS, not in its comments', () => {
  assert.deepEqual(colours('a.css', '.a{color:#fff}\n/* #000 */\n.b{box-shadow:0 0 1px rgba(0,0,0,.5)}'), [
    [1, '#fff'],
    [3, 'rgba(']
  ])
})

void test('finds colour strings in script, not issue numbers or ids', () => {
  assert.deepEqual(colours('a.ts', "const a = '#a3e635'\n// '#fff'\nconst b = t('see #242')\nel.querySelector('#tabbar')"), [[1, '#a3e635']])
})

void test('a colour-ok comment lets a data colour through', () => {
  assert.deepEqual(colours('a.ts', "// colour-ok: a band is red\nconst red = '#ff0000'\nconst x = '#000' // colour-ok"), [])
})

void test("old Safari's plain stand-in right before a color-mix() may stay", () => {
  assert.deepEqual(colours('a.css', '.a{background:rgba(1,2,3,.2);background:color-mix(in srgb,var(--x) 20%,transparent)}\n.b{color:#fff;background:color-mix(in srgb,var(--x) 2%,transparent)}'), [[2, '#fff']])
})
