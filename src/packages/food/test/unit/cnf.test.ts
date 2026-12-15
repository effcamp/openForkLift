import { describe, expect, it } from 'vitest'
import { readCnf } from '@/modules/sources/cnf'

const tables = {
  groups: '﻿CNF_Food_Group_Code,CNF_Food_Group_Description_EN,CNF_Food_Group_Description_FR\r\n1,Dairy and Egg Products,Produits laitiers\r\n12,Nuts and Seeds,Noix\r\n',
  nutrientNames:
    'Nutrient_Code,Nutrient_Symbol,Nutrient_Unit,Nutrient_Name_EN\n203,PROT,Gram,Protein\n204,FAT,Gram,Fat\n205,CARB,Gram,"Carbohydrate, total"\n208,KCAL,kilocalorie,Energy\n268,KJ,kilojoule,Energy\n324,D-IU,International Unit,Vitamin D\n328,D-µg,Microgram,Vitamin D\n621,22:6n-3DHA,Gram,DHA\n',
  foods:
    'Food_Code,Food_Description_EN,Food_Description_FR,Alternate_Description_EN,Alternate_Description_FR,Food_Source_Code,USDA_NDB_Code,CNF_Food_Group_Code,Comment_EN,Comment_FR,ScientificName,Food_Last_Updated_Date\n' +
    '113,"Milk, fluid, whole, 3.25% M.F.","Lait, entier",homo milk,,37,01077,1,"Neilson, Sealtest",,,2026-01-28\n' +
    '9,"Nuts, plain",Noix,,,0,12061,12,,,,2012-06-29\n',
  amounts:
    'Food_Code,Nutrient_Code,Nutrient_Amount,STD_Error\n113,203,3.154375,0\n113,204,3.16,0\n113,205,4.79,0\n113,208,61,0\n113,268,255,0\n113,324,41.2,0\n113,328,1.030000,0\n113,621,0.002,0\n9,203,,0\n',
  measureNames: 'Measure_Code,Measure_Description_and_Unit_EN,Measure_Description_and_Unit_FR\n341,100 ml,100 ml\n415,250 ml,250 ml\n500,100 g,100 g\n7,1 glass,1 verre\n8,Bone,Os\n',
  measures:
    'Food_Code,Measure_Type_Code,Measure_Code,Measure_Weight_Conversion\n113,6,341,103.128\n113,6,415,257.819\n113,6,500,100\n113,6,7,206\n113,3,8,40\n',
}

describe('Canadian Nutrient File', () => {
  const [milk, nuts] = readCnf(tables)
  it('joins the tables into a food, with the values as published', () => {
    expect(milk.food).toMatchObject({ source: 'cnf', sourceId: '113', name: 'Milk, fluid, whole, 3.25% M.F.', category: 'Dairy and Egg Products', license: 'OGL-Canada-2.0', synonyms: ['homo milk'] })
    // kJ and IU have no place of their own; DHA is mg here and g there
    expect(milk.food.nutrients).toEqual({ protein: 3.154375, fat: 3.16, carbohydrate: 4.79, energy: 61, vitamin_d: 1.03, omega3_dha: 2 })
    expect(milk.food.attribution).toContain('Health Canada')
  })
  it('offers its measures, a piece first, without waste or plain grams, and takes density from the volumes', () => {
    expect(milk.food.servings.map((s) => s.label)).toEqual(['1 glass', '250 ml', '100 ml'])
    expect(milk.food.defaultServingId).toBe('m7')
    expect(milk.food.density).toBeCloseTo(1.031, 3)
  })
  it('says which foods Health Canada copied from USDA unchanged, and puts groups under USDA names', () => {
    expect(milk.copyOfNdb).toBeNull()
    expect(nuts.copyOfNdb).toBe(12061)
    expect(nuts.food.category).toBe('Nut and Seed Products')
    expect(nuts.food.qualityFlags).toContain('no_nutrition_data')
  })
})
