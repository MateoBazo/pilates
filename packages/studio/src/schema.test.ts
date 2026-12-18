import { describe, expect, it } from 'vitest'
import { formatPrice, packageExpiry, resourcesFromConfig } from './derive'
import { defineStudio, type StudioConfigInput, studioConfigSchema, studioContentSchema } from './schema'

const valid: StudioConfigInput = {
  slug: 'mi-estudio',
  name: 'Mi Estudio',
  dataStatus: 'example',
  timezone: 'America/La_Paz',
  currency: 'BOB',
  room: { reformers: 10 },
  policies: { freeCancelHoursBefore: 6, maxAdvanceBookingDays: 14, maxBookingsPerWeek: null },
  packages: [{ id: 'pack-8', name: 'Pack 8', credits: 8, priceCents: 48000, validityDays: 60 }],
  classTypes: [{ id: 'reformer', name: 'Reformer', durationMinutes: 50 }],
  coaches: [],
  modules: {},
  payments: { manualMethods: ['cash'] },
}

const parse = (patch: Record<string, unknown>) => studioConfigSchema.safeParse({ ...valid, ...patch })
const messages = (patch: Record<string, unknown>) => {
  const r = parse(patch)
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)
}

describe('studioConfigSchema', () => {
  it('acepta una configuración válida y completa los valores por defecto', () => {
    const r = studioConfigSchema.parse(valid)
    expect(r.locale).toBe('es-BO')
    expect(r.room.labelPrefix).toBe('Camilla')
    expect(r.modules).toEqual({
      waitlist: false,
      whatsappReminders: false,
      qrPayments: false,
      invoicing: false,
    })
    expect(r.packages[0]?.active).toBe(true)
  })

  it('defineStudio devuelve la configuración sin tocarla', () => {
    expect(defineStudio(valid)).toBe(valid)
  })

  it.each([
    ['slug con mayúsculas', { slug: 'MiEstudio' }, 'slug'],
    ['slug demasiado corto', { slug: 'ab' }, 'slug'],
    ['zona horaria inexistente', { timezone: 'Marte/Olimpo' }, 'timezone'],
    ['moneda no soportada', { currency: 'USD' }, 'currency'],
    ['cero camillas', { room: { reformers: 0 } }, 'room.reformers'],
    ['camillas fraccionarias', { room: { reformers: 2.5 } }, 'room.reformers'],
    [
      'ventana de cancelación negativa',
      { policies: { ...valid.policies, freeCancelHoursBefore: -1 } },
      'policies.freeCancelHoursBefore',
    ],
    ['sin paquetes', { packages: [] }, 'packages'],
    [
      'precio con decimales (el dinero va en centavos enteros)',
      { packages: [{ ...valid.packages[0], priceCents: 480.5 }] },
      'packages.0.priceCents',
    ],
    ['precio negativo', { packages: [{ ...valid.packages[0], priceCents: -1 }] }, 'packages.0.priceCents'],
    ['paquete con 0 créditos', { packages: [{ ...valid.packages[0], credits: 0 }] }, 'packages.0.credits'],
    ['sin métodos de pago manual', { payments: { manualMethods: [] } }, 'payments.manualMethods'],
    ['método de pago desconocido', { payments: { manualMethods: ['bitcoin'] } }, 'payments.manualMethods'],
    ['dataStatus inválido', { dataStatus: 'quizas' }, 'dataStatus'],
  ])('rechaza: %s', (_n, patch, path) => {
    expect(messages(patch).some((m) => m.startsWith(path))).toBe(true)
  })

  it('rechaza ids duplicados dentro de paquetes, tipos de clase y coaches', () => {
    const dupPack = { packages: [valid.packages[0], valid.packages[0]] }
    expect(messages(dupPack).join()).toContain('id duplicado: pack-8')
    const dupCoach = {
      coaches: [
        { id: 'ana', name: 'Ana' },
        { id: 'ana', name: 'Ana 2' },
      ],
    }
    expect(messages(dupCoach).join()).toContain('id duplicado: ana')
    const dupClass = { classTypes: [valid.classTypes[0], valid.classTypes[0]] }
    expect(messages(dupClass).join()).toContain('id duplicado: reformer')
  })
})

describe('studioContentSchema', () => {
  const content = {
    hero: { title: 'T', subtitle: 'S' },
    contact: { address: 'Calle 1', phone: '7000', whatsapp: '+59170000000', schedule: 'L-V' },
  }
  it('acepta contenido mínimo', () => {
    expect(studioContentSchema.safeParse(content).success).toBe(true)
  })
  it.each(['abc', '+591 7000 0000', '123'])('rechaza WhatsApp inválido: %s', (w) => {
    expect(
      studioContentSchema.safeParse({ ...content, contact: { ...content.contact, whatsapp: w } }).success,
    ).toBe(false)
  })
  it('rechaza un email inválido', () => {
    expect(
      studioContentSchema.safeParse({ ...content, contact: { ...content.contact, email: 'no-es-email' } })
        .success,
    ).toBe(false)
  })
})

describe('derivados de la configuración', () => {
  it('genera exactamente las camillas configuradas, numeradas desde 1', () => {
    const res = resourcesFromConfig(studioConfigSchema.parse(valid))
    expect(res).toHaveLength(10)
    expect(res[0]).toEqual({ label: 'Camilla 1', position: 1 })
    expect(res[9]).toEqual({ label: 'Camilla 10', position: 10 })
  })

  it('calcula el vencimiento de un paquete en días', () => {
    expect(packageExpiry(30, new Date('2026-01-01T00:00:00Z')).toISOString()).toBe('2026-01-31T00:00:00.000Z')
  })

  it('formatea el precio en bolivianos desde centavos', () => {
    expect(formatPrice(48000, 'es-BO', 'BOB')).toMatch(/480/)
  })
})

describe('landing (contenido de la página principal)', () => {
  const base = {
    hero: { title: 'X', subtitle: 'Y' },
    contact: { address: 'a', phone: '1', whatsapp: '+59170000000', schedule: 's' },
  }
  const parseContent = (landing?: unknown) =>
    studioContentSchema.safeParse(landing === undefined ? base : { ...base, landing })

  it('es opcional: sin landing se completan listas vacías (la web no dibuja esas secciones)', () => {
    const r = parseContent()
    expect(r.success).toBe(true)
    expect(r.data?.landing).toEqual({ pillars: [], classTypes: [], steps: [], coaches: [], faq: [] })
  })

  it('acepta un landing completo', () => {
    const r = parseContent({
      eyebrow: 'Reformer',
      pillars: [{ title: 'Fuerza', text: 'Centro fuerte', image: 'strength' }],
      classTypes: [{ name: 'Reformer', level: 'Todos', minutes: 50, description: 'Clase' }],
      steps: [{ title: 'Crea tu cuenta', text: 'Correo y contraseña' }],
      coaches: [{ name: 'Carla', specialty: 'Reformer', since: 2018, bio: 'Profe' }],
      faq: [{ question: '¿Y?', answer: 'Sí' }],
      mapUrl: 'https://maps.google.com/?q=x',
    })
    expect(r.success).toBe(true)
  })

  it.each([
    ['un mapa que no es https', { mapUrl: 'http://maps.example.com/x' }],
    ['un mapa que no es una URL', { mapUrl: 'javascript:alert(1)' }],
    ['una foto que la landing no conoce', { pillars: [{ title: 'a', text: 'b', image: 'otra' }] }],
    ['una clase de 5 minutos', { classTypes: [{ name: 'a', level: 'b', minutes: 5, description: 'd' }] }],
    ['un coach desde el año 1800', { coaches: [{ name: 'a', specialty: 'b', since: 1800, bio: 'c' }] }],
    ['un texto vacío', { faq: [{ question: '   ', answer: 'x' }] }],
    ['un manifiesto sin párrafos', { manifesto: { title: 't', paragraphs: [] } }],
    ['más de 4 pilares', { pillars: Array.from({ length: 5 }, (_, i) => ({ title: `t${i}`, text: 'x' })) }],
  ])('rechaza %s', (_name, landing) => {
    expect(parseContent(landing).success).toBe(false)
  })
})
