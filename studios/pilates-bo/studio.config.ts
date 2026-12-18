import { defineStudio } from '@pilates/studio'

// PilatesBO — primer estudio. 10 camillas CONFIRMADAS; el resto son valores de EJEMPLO
// (dataStatus: 'example') hasta el relevamiento con el estudio (STANDARDS §16, pendiente A).
export default defineStudio({
  slug: 'pilates-bo',
  name: 'PilatesBO',
  dataStatus: 'example',
  timezone: 'America/La_Paz',
  currency: 'BOB',

  room: { reformers: 10, labelPrefix: 'Camilla' },

  policies: { freeCancelHoursBefore: 6, maxAdvanceBookingDays: 14, maxBookingsPerWeek: null },

  packages: [
    { id: 'clase-suelta', name: 'Clase suelta', credits: 1, priceCents: 8000, validityDays: 14 },
    { id: 'pack-4', name: 'Pack 4 clases', credits: 4, priceCents: 28000, validityDays: 30 },
    { id: 'pack-8', name: 'Pack 8 clases', credits: 8, priceCents: 48000, validityDays: 60 },
    { id: 'pack-12', name: 'Pack 12 clases', credits: 12, priceCents: 66000, validityDays: 90 },
  ],

  classTypes: [
    { id: 'reformer', name: 'Reformer', description: 'Clase de pilates en camilla.', durationMinutes: 50 },
  ],

  coaches: [],

  modules: { waitlist: false, whatsappReminders: false, qrPayments: false, invoicing: false },

  payments: { manualMethods: ['cash', 'bank_transfer', 'qr_receipt'] },
})
