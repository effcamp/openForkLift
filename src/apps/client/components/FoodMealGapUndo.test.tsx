// @vitest-environment happy-dom
// The Undo of a meal's answer is in a toast, which outlives the card and the diary it was on.
import { expect, it } from 'vitest'
import { BROKE, foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { FoodMealGap } from './FoodMealGap.tsx'
import { Link } from 'react-router-dom'

const screen = foodScreen()

it('takes the answer back also from another screen, and a refused one leaves the question', async () => {
  const gap = { date: '2026-12-15', mealSlot: 'lunch', name: 'Lunch' }
  let answer: string | null = null
  const s = serveFood({
    'food.diary.gaps': () => ({ items: answer ? [] : [gap] }),
    'food.diary.answerGap': (i: { answer: string | null }) => {
      answer = i.answer
      return { ok: true }
    }
  })
  await screen.open('/food', {
    '/food': (
      <>
        <Link to="/home">Home</Link>
        <FoodMealGap date="2026-12-16" today="2026-12-16" go={() => {}} />
      </>
    ),
    '/home': <p>Home</p>
  })
  s.fail('food.diary.answerGap', 500)
  await screen.tap('Skipped it')
  await screen.until(() => expect(screen.said()).toBe(BROKE))
  expect(screen.page()).toContain('Nothing in Lunch')
  s.fail('food.diary.answerGap', null)
  await screen.tap('Skipped it')
  await screen.until(() => expect(screen.said()).toBe('Noted: the day counts without it.'))
  expect(answer).toBe('skipped')
  await screen.tap('Home')
  await screen.until(() => expect(screen.at()).toBe('/home'))
  await screen.tap('Undo')
  await screen.until(() => expect(answer).toBeNull())
})
