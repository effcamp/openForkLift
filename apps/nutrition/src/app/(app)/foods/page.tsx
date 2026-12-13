'use client'
// The Foods tab: browse and search the catalogue, own products and recipes. Logging from here
// goes to the meal of the hour (changeable in the sheet).
import { useApp } from '@/components/AppProvider'
import { defaultMeal } from '@/components/AddSheet'
import { FoodBrowser } from '@/components/FoodBrowser'
import { Header } from '@/components/ui'
import { localISO } from '@/lib/client/format'

export default function FoodsPage() {
  const { t, user } = useApp()
  return (
    <>
      <Header title={t('foods.title')} />
      <FoodBrowser mode="browse" date={localISO()} meal={defaultMeal(user.settings.mealSlots)} />
    </>
  )
}
