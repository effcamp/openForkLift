import type { LicenseInfo } from './types'

export const LICENSES = {
  off: {
    id: 'ODbL-1.0',
    name: 'Open Database License 1.0',
    url: 'https://opendatacommons.org/licenses/odbl/1-0/',
    attribution: 'Open Food Facts contributors, openfoodfacts.org',
    redistributable: true,
    imageLicense: 'CC-BY-SA-3.0',
  },
  usda: {
    id: 'CC0-1.0',
    name: 'Public domain (CC0 1.0)',
    url: 'https://fdc.nal.usda.gov/',
    attribution: 'U.S. Department of Agriculture, Agricultural Research Service. FoodData Central.',
    redistributable: true,
  },
  cnf: {
    id: 'OGL-Canada-2.0',
    name: 'Open Government Licence - Canada 2.0',
    url: 'https://open.canada.ca/en/open-government-licence-canada',
    // the source as Health Canada asks for it, and the licence's own sentence
    attribution: 'Canadian Nutrient File, Health Canada, 2026. Contains information licensed under the Open Government Licence – Canada.',
    redistributable: true,
    source: 'https://open.canada.ca/data/en/dataset/1b6139bd-ed7e-4043-bc28-ff00e10f3109',
  },
  dsld: {
    id: 'US-PD',
    name: 'U.S. Government work (public domain)',
    url: 'https://dsld.od.nih.gov/',
    attribution: 'NIH Office of Dietary Supplements, Dietary Supplement Label Database (DSLD)',
    redistributable: true,
  },
  user: {
    id: 'user-contributed',
    name: 'Contributed by a user of this server',
    url: '',
    attribution: 'Contributed on this openNutrition server',
    redistributable: true,
  },
} satisfies Record<string, LicenseInfo>
