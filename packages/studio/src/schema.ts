import { z } from 'zod'

/** Zona horaria IANA válida (p. ej. America/La_Paz). Se valida con el motor de Intl, sin lista propia. */
const timeZone = z.string().refine(
  (tz) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz })
      return true
    } catch {
      return false
    }
  },
  { message: 'Zona horaria IANA inválida' },
)

const slug = z
  .string()
  .regex(/^[a-z][a-z0-9-]{1,38}[a-z0-9]$/, 'slug: minúsculas, números y guiones (3–40 caracteres)')
const id = z.string().regex(/^[a-z][a-z0-9-]*$/, 'id: minúsculas, números y guiones')
/** Dinero en centavos de la unidad menor (STANDARDS §2.5). Nunca decimales. */
const cents = z.number().int().nonnegative()

const packagePlan = z.object({
  id,
  name: z.string().min(1),
  credits: z.number().int().positive(),
  priceCents: cents,
  /** Días de vigencia desde la compra/acreditación. */
  validityDays: z.number().int().positive(),
  active: z.boolean().default(true),
})

const classType = z.object({
  id,
  name: z.string().min(1),
  description: z.string().default(''),
  durationMinutes: z.number().int().min(10).max(180),
})

const coach = z.object({
  id,
  name: z.string().min(1),
  bio: z.string().default(''),
  active: z.boolean().default(true),
})

export const studioConfigSchema = z
  .object({
    slug,
    name: z.string().min(1),
    /**
     * `example`: valores de relleno (no se despliega a producción).
     * `confirmed`: datos validados con el estudio.
     */
    dataStatus: z.enum(['example', 'confirmed']),
    locale: z.string().default('es-BO'),
    timezone: timeZone,
    currency: z.literal('BOB'),

    room: z.object({
      /** Cantidad de camillas (reformers). */
      reformers: z.number().int().min(1).max(60),
      labelPrefix: z.string().min(1).default('Camilla'),
    }),

    policies: z.object({
      /** Horas mínimas de anticipación para cancelar y recuperar el crédito (STANDARDS §5.7). */
      freeCancelHoursBefore: z.number().min(0).max(168),
      /** Cuántos días hacia adelante se puede reservar. */
      maxAdvanceBookingDays: z.number().int().min(1).max(365),
      /** Máximo de reservas activas por cliente en la semana. null = sin límite. */
      maxBookingsPerWeek: z.number().int().positive().nullable(),
    }),

    packages: z.array(packagePlan).min(1),
    classTypes: z.array(classType).min(1),
    coaches: z.array(coach),

    /** Módulos activables por estudio (feature flags, STANDARDS §4.4). */
    modules: z.object({
      waitlist: z.boolean().default(false),
      whatsappReminders: z.boolean().default(false),
      qrPayments: z.boolean().default(false),
      invoicing: z.boolean().default(false),
    }),

    payments: z.object({
      /** Métodos que recepción puede registrar a mano (pago manual, STANDARDS §9.1). */
      manualMethods: z.array(z.enum(['cash', 'bank_transfer', 'qr_receipt'])).min(1),
    }),
  })
  .superRefine((cfg, ctx) => {
    for (const [key, list] of [
      ['packages', cfg.packages],
      ['classTypes', cfg.classTypes],
      ['coaches', cfg.coaches],
    ] as const) {
      const seen = new Set<string>()
      list.forEach((item, i) => {
        if (seen.has(item.id)) {
          ctx.addIssue({ code: 'custom', path: [key, i, 'id'], message: `id duplicado: ${item.id}` })
        }
        seen.add(item.id)
      })
    }
  })

export type StudioConfig = z.infer<typeof studioConfigSchema>
export type StudioConfigInput = z.input<typeof studioConfigSchema>

/** Textos editables de la web pública (content.es.json). */
export const studioContentSchema = z.object({
  hero: z.object({ title: z.string().min(1), subtitle: z.string().min(1) }),
  about: z.string().default(''),
  contact: z.object({
    address: z.string().min(1),
    phone: z.string().min(1),
    whatsapp: z.string().regex(/^\+?\d{8,15}$/, 'WhatsApp: solo dígitos, con o sin +'),
    email: z.email().optional(),
    schedule: z.string().min(1),
  }),
  social: z.object({ instagram: z.string().optional(), facebook: z.string().optional() }).default({}),
})

export type StudioContent = z.infer<typeof studioContentSchema>

/** Variables CSS que todo `theme.css` debe definir (la UI las consume; nunca colores hardcodeados). */
export const requiredThemeVariables = [
  '--brand-primary',
  '--brand-secondary',
  '--brand-bg',
  '--brand-text',
] as const

/** Identidad para `studio.config.ts`: valida tipos en compilación y devuelve el objeto tal cual. */
export function defineStudio(config: StudioConfigInput): StudioConfigInput {
  return config
}
