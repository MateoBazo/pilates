import { defineStudio } from '@pilates/studio'

// PLANTILLA: `pnpm studio:new <slug> "<Nombre>"` copia esta carpeta y reemplaza __SLUG__ y __NAME__.
// Todo lo que sea de relleno debe quedar en dataStatus: 'example' hasta confirmarlo con el estudio.
export default defineStudio({
  slug: '__SLUG__',
  name: '__NAME__',
  dataStatus: 'example',
  timezone: 'America/La_Paz',
  currency: 'BOB',
  room: { reformers: 8 },
  policies: { freeCancelHoursBefore: 6, maxAdvanceBookingDays: 14, maxBookingsPerWeek: null },
  packages: [{ id: 'pack-8', name: 'Pack 8 clases', credits: 8, priceCents: 48000, validityDays: 60 }],
  classTypes: [{ id: 'reformer', name: 'Reformer', durationMinutes: 50 }],
  coaches: [],
  modules: {},
  payments: { manualMethods: ['cash', 'bank_transfer'] },
})
