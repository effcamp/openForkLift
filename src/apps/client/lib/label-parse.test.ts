// The text of real labels as PaddleOCR read it, misreadings included (label-parse.fixtures.json:
// each line of text with its four corners), and the rules a table's wording needs.
import { describe, expect, it } from 'vitest'
import { parseLabel } from './label-parse.ts'
import { bodyFromForm, doubtsOf, emptyForm, formFromLabel } from './own-food.ts'
import type { TextBox } from './ocr.ts'
import saved from './label-parse.fixtures.json'

const real = (name: keyof typeof saved) =>
  parseLabel(
    saved[name].map(([text, q]) => {
      const n = q as number[]
      const at = (i: number): [number, number] => [n[i] ?? 0, n[i + 1] ?? 0]
      return { text: String(text), score: 1, quad: [at(0), at(2), at(4), at(6)] }
    })
  )
/** Lines of a straight table, 30 pixels apart; `|` starts a box further to the right. */
const table = (...lines: string[]) =>
  parseLabel(
    lines.flatMap((line, i) =>
      line.split('|').map((text, col): TextBox => {
        const [x, y] = [col * 300, i * 30]
        const w = text.length * 10
        return {
          text: text.trim(),
          score: 1,
          quad: [
            [x, y],
            [x + w, y],
            [x + w, y + 20],
            [x, y + 20]
          ]
        }
      })
    )
  )

describe('labels as read from photos', () => {
  it('reads a Canadian table, whichever language comes first, and names the serving in English', () => {
    expect(real('sliced bread, French first')).toEqual({
      values: {
        energy: 190,
        fat: 2,
        saturated_fat: 0.3,
        trans_fat: 0,
        carbohydrate: 36,
        fibre: 4,
        sugars: 1,
        protein: 9,
        cholesterol: 0,
        sodium: 310,
        potassium: 75,
        calcium: 50,
        iron: 2.5
      },
      check: [],
      serving: { label: '2 average sices', size: 80, unit: 'g' },
      columns: false
    })
  })

  it('reads a US table, its added sugars and soluble fibre left alone', () => {
    const r = real('cereal, US')
    expect(r?.values).toMatchObject({ energy: 200, carbohydrate: 46, fibre: 7, sugars: 5, iron: 18 })
    expect(r?.serving).toEqual({ label: '1/2 cup', size: 58, unit: 'g' })
    expect(r?.check).toEqual([])
  })

  it('joins names and amounts read as separate pieces', () => {
    const r = real('bar, US, names and amounts apart')
    expect(r?.values).toMatchObject({ energy: 200, sodium: 190, fibre: 5, sugars: 14, calcium: 50 })
    expect(r?.serving).toEqual({ label: '1 bar', size: 52, unit: 'g' })
  })

  it('takes the first of two columns, with that column’s serving', () => {
    const r = real('bran cereal, two columns with their own serving')
    expect(r?.values).toMatchObject({ energy: 220, fat: 3.5, carbohydrate: 56, fibre: 22, protein: 9, sodium: 390 })
    expect(r?.serving).toEqual({ label: '1 cup', size: 72, unit: 'g' })
    expect(r?.columns).toBe(true)
  })

  it('reads a table set as running text', () => {
    const r = real('nut butter, US running text')
    expect(r?.values).toMatchObject({ energy: 200, fat: 16, saturated_fat: 4, trans_fat: 0, carbohydrate: 8 })
    expect(r?.serving).toMatchObject({ size: 32, unit: 'g' })
  })

  it('leaves out what a short table calls not significant', () => {
    expect(real('honey, short table')?.values).toEqual({ energy: 60, fat: 0, carbohydrate: 17, sugars: 16, protein: 0 })
  })

  it('marks what a bad photo got wrong', () => {
    const blurred = real('mayonnaise, out of focus')
    expect(blurred?.values).toMatchObject({ fat: 100, saturated_fat: 10 }) // really 10 and 1
    expect(blurred?.check).toEqual(expect.arrayContaining(['fat', 'saturated_fat']))
    const crinkled = real('bread, crinkled bag')
    expect(crinkled?.values).toMatchObject({ carbohydrate: 7, sugars: 26 }) // really 37 and 2
    expect(crinkled?.serving?.size).toBe(6) // really 86
    expect(crinkled?.check).toEqual(expect.arrayContaining(['carbohydrate', 'sugars', 'serving']))
    expect(real('granola, US two columns in narrow type')?.check).toContain('fibre') // 6, read as 8
  })
})

describe('the wording of a table', () => {
  it('finds no label where there is none', () => {
    expect(parseLabel([])).toBeNull()
    expect(table('INGREDIENTS: Purified Water, Potassium', 'Bicarbonate, Sodium Bicarbonate, Calcium')).toBeNull()
    expect(table('Smooth', 'Peanut butter', '500 g')).toBeNull()
  })

  it('reads zeros that look like the letter O, and never a % as an amount', () => {
    const r = table('Calories 120', 'Total Fat 13g | 17%', 'Cholesterol Omg | 0%', 'Dietary Fiber Og', 'Calcium | 2%')
    expect(r?.values).toEqual({ energy: 120, fat: 13, cholesterol: 0, fibre: 0 })
    expect(r?.check).toEqual([])
  })

  it('keeps a number whose unit was misread, marked', () => {
    const r = table('Calories 60', 'Fat / Lipides 59', 'Protein / Protéines 2', 'Sodium 65 mg')
    expect(r?.values).toMatchObject({ fat: 5, protein: 2, sodium: 65 })
    expect(r?.check).toEqual(['fat', 'protein'])
  })

  it('reads decimal commas, and "less than 1 g" as about half, marked', () => {
    const r = table('Calories 50', 'Lipides 2,5 g', 'Dietary Fiber less than 1g', 'Protein 1 g')
    expect(r?.values).toMatchObject({ fat: 2.5, fibre: 0.5 })
    expect(r?.check).toContain('fibre')
  })

  it('does not take the footnote or an older table’s calories from fat for the calories', () => {
    expect(table('Calories from Fat 70', 'Calories 90', 'Fat 8 g')?.values.energy).toBe(90)
    expect(table('Fat 8 g', 'Protein 1 g', 'Sodium 5 mg', 'calories a day | 2000')?.values.energy).toBeUndefined()
  })

  it('marks calories that no table prints, or that the rest cannot add up to', () => {
    expect(table('Calories 108', 'Fat 10 g')?.check).toEqual(['energy'])
    expect(table('Calories 280', 'Fat 1 g', 'Carbohydrate 27 g', 'Protein 6 g')?.check).toEqual(['energy'])
    expect(table('Calories 280', 'Fat 17 g', 'Carbohydrate 27 g', 'Fibre 5 g', 'Protein 6 g')?.check).toEqual([])
  })

  it('reads a serving in ml, with or without a household measure', () => {
    expect(table('Per 1 cup (250 mL)', 'Calories 120')?.serving).toEqual({ label: '1 cup', size: 250, unit: 'ml' })
    expect(table('Per 500 mL / par 500 mL', 'Calories 0')?.serving).toEqual({ label: '', size: 500, unit: 'ml' })
    expect(table('Serving size | 1 slice (28g/1.0oz)', 'Calories 60')?.serving).toEqual({
      label: '1 slice',
      size: 28,
      unit: 'g'
    })
  })

  it('takes a comma before three digits for thousands', () => {
    const r = table('Calories 300', 'Total Fat 0,125g', 'Sodium 1,200mg', 'Potassium | 1,050 mg', 'Protein 2,5 g')
    expect(r?.values).toEqual({ energy: 300, fat: 0.125, sodium: 1200, potassium: 1050, protein: 2.5 })
  })

  it('keeps the calories that share a line with "Calories from Fat"', () => {
    expect(table('Calories 250 Calories from Fat 110', 'Total Fat 12g')?.values).toEqual({ energy: 250, fat: 12 })
    expect(table('Calories 250', 'Calories from Fat | 110', 'Total Fat 12g')?.values).toEqual({ energy: 250, fat: 12 })
  })

  it('reads "less than 1g" in a column of its own', () => {
    const r = table('Calories 100', 'Dietary Fiber | less than 1g | 3%')
    expect(r?.values.fibre).toBe(0.5)
    expect(r?.check).toContain('fibre')
  })
})

describe('the food form from a label', () => {
  it('takes the label’s values per serving and keeps what was typed', () => {
    const r = real('honey, short table')
    if (!r) throw new Error('not read')
    const f = formFromLabel(
      { ...emptyForm('Honey'), brand: 'Acme', barcode: '4006381333931', values: { sodium: 5 } },
      r
    )
    expect(f).toMatchObject({ name: 'Honey', brand: 'Acme', per: 'serving', servingSize: 20, servingLabel: '1 tbsp' })
    expect(f.values.sodium).toBeNull()
    expect(bodyFromForm(f, 'serving')).toMatchObject({
      barcode: '4006381333931',
      nutrients: { energy: 300, carbohydrate: 85, sugars: 80 },
      servings: [{ label: '1 tbsp', quantity: 20, unit: 'g' }]
    })
  })
  it('keeps the serving known before when the label’s is not readable, to be looked at', () => {
    const r = { values: { energy: 60 }, check: [], serving: null, columns: false }
    const was = { ...emptyForm('Honey'), servingSize: 20, servingLabel: '1 tbsp' }
    expect(formFromLabel(was, r)).toMatchObject({ servingSize: 20, servingLabel: '1 tbsp' })
    expect(doubtsOf(was, r)).toEqual(['serving'])
    expect(doubtsOf(emptyForm(), r)).toEqual([])
  })
})
