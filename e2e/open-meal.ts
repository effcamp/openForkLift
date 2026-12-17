// Every meal of the diary starts as one line: opens one that is still closed.
import { expect, type Page } from '@playwright/test'

export async function openMeal(page: Page, name: string): Promise<void> {
  const meal = page.getByRole('region', { name, exact: true })
  await expect(meal).toBeVisible()
  if (await meal.getByRole('button', { name: `Collapse ${name}` }).count()) return
  await meal.getByRole('button', { expanded: false }).click()
  await expect(meal.getByRole('button', { name: `Collapse ${name}` })).toBeVisible()
}

/** Opens every meal, for a food logged in the one the clock picked. */
export async function openMeals(page: Page): Promise<void> {
  for (const name of ['Breakfast', 'Lunch', 'Dinner', 'Snacks']) await openMeal(page, name)
}
