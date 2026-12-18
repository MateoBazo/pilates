import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  addDays,
  assertValidSlot,
  assertValidTimezone,
  localDateOf,
  localInstant,
  occurrencesBetween,
  weekdayOf,
} from './recurrence'

const LA_PAZ = 'America/La_Paz' // UTC−4, sin horario de verano
const NY = 'America/New_York' // con DST: caso de prueba para no atar el código a una sola zona
const iso = (d: Date) => d.toISOString()
const monday7 = { weekday: 1, startTime: '07:00', durationMinutes: 50 }

describe('occurrencesBetween: Bolivia (UTC−4 fijo)', () => {
  it('lunes 07:00 local = 11:00 UTC y dura 50 minutos', () => {
    // 2026-03-09 es lunes
    const [o] = occurrencesBetween(monday7, LA_PAZ, '2026-03-09', '2026-03-09')
    expect(o?.localDate).toBe('2026-03-09')
    expect(iso(o?.startsAt as Date)).toBe('2026-03-09T11:00:00.000Z')
    expect(iso(o?.endsAt as Date)).toBe('2026-03-09T11:50:00.000Z')
  })

  it('devuelve un lunes por semana, ambos extremos incluidos', () => {
    const out = occurrencesBetween(monday7, LA_PAZ, '2026-03-02', '2026-03-23')
    expect(out.map((o) => o.localDate)).toEqual(['2026-03-02', '2026-03-09', '2026-03-16', '2026-03-23'])
  })

  it('arranca en el primer día que coincide aunque el rango empiece otro día', () => {
    expect(occurrencesBetween(monday7, LA_PAZ, '2026-03-03', '2026-03-16').map((o) => o.localDate)).toEqual([
      '2026-03-09',
      '2026-03-16',
    ])
  })

  it('un rango sin ese día devuelve vacío', () => {
    expect(occurrencesBetween(monday7, LA_PAZ, '2026-03-10', '2026-03-15')).toEqual([])
  })

  it('una clase de las 20:30 locales cae al día siguiente en UTC (medianoche)', () => {
    const [o] = occurrencesBetween(
      { weekday: 5, startTime: '20:30', durationMinutes: 60 },
      LA_PAZ,
      '2026-03-13',
      '2026-03-13',
    )
    expect(iso(o?.startsAt as Date)).toBe('2026-03-14T00:30:00.000Z') // viernes local → sábado UTC
    expect(o?.localDate).toBe('2026-03-13') // pero el día LOCAL sigue siendo viernes
  })

  it('cruza fin de mes y de año', () => {
    const out = occurrencesBetween(monday7, LA_PAZ, '2026-12-28', '2027-01-04')
    expect(out.map((o) => o.localDate)).toEqual(['2026-12-28', '2027-01-04'])
  })

  it('año bisiesto: existe el 29 de febrero', () => {
    const out = occurrencesBetween(
      { weekday: 6, startTime: '09:00', durationMinutes: 50 },
      LA_PAZ,
      '2028-02-26',
      '2028-03-04',
    )
    expect(out.map((o) => o.localDate)).toEqual(['2028-02-26', '2028-03-04'])
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01')
  })

  it('cada ocurrencia cae en el día de la semana pedido, para los 7 días', () => {
    for (let weekday = 1; weekday <= 7; weekday++) {
      const out = occurrencesBetween(
        { weekday, startTime: '07:00', durationMinutes: 50 },
        LA_PAZ,
        '2026-03-01',
        '2026-03-31',
      )
      expect(out.length).toBeGreaterThanOrEqual(4)
      for (const o of out) {
        const dow = new Date(`${o.localDate}T12:00:00Z`).getUTCDay() || 7
        expect(dow).toBe(weekday)
      }
    }
  })
})

describe('occurrencesBetween: zona con horario de verano (EE. UU.)', () => {
  const slot = { weekday: 1, startTime: '07:00', durationMinutes: 50 }

  it('la clase de las 07:00 locales NO se mueve cuando cambia la hora: cambia su instante UTC', () => {
    // El cambio a horario de verano fue el domingo 2026-03-08
    const out = occurrencesBetween(slot, NY, '2026-03-02', '2026-03-09')
    expect(iso(out[0]?.startsAt as Date)).toBe('2026-03-02T12:00:00.000Z') // invierno UTC−5
    expect(iso(out[1]?.startsAt as Date)).toBe('2026-03-09T11:00:00.000Z') // verano UTC−4
  })

  it('un horario dentro del hueco de primavera (02:30 no existe) se corre hacia adelante', () => {
    const [o] = occurrencesBetween(
      { weekday: 7, startTime: '02:30', durationMinutes: 50 },
      NY,
      '2026-03-08',
      '2026-03-08',
    )
    expect(iso(o?.startsAt as Date)).toBe('2026-03-08T07:30:00.000Z') // 03:30 EDT
  })

  it('un horario ambiguo de otoño (01:30 ocurre dos veces) usa la primera pasada, y es estable', () => {
    const [o] = occurrencesBetween(
      { weekday: 7, startTime: '01:30', durationMinutes: 50 },
      NY,
      '2026-11-01',
      '2026-11-01',
    )
    expect(iso(o?.startsAt as Date)).toBe('2026-11-01T05:30:00.000Z') // 01:30 EDT (la primera)
    expect(
      occurrencesBetween(
        { weekday: 7, startTime: '01:30', durationMinutes: 50 },
        NY,
        '2026-11-01',
        '2026-11-01',
      ),
    ).toEqual([o])
  })

  it('la duración es absoluta aunque cruce un cambio de hora', () => {
    const [o] = occurrencesBetween(
      { weekday: 7, startTime: '01:30', durationMinutes: 120 },
      NY,
      '2026-03-08',
      '2026-03-08',
    )
    expect((o?.endsAt.getTime() as number) - (o?.startsAt.getTime() as number)).toBe(120 * 60_000)
  })
})

describe('occurrencesBetween: validación', () => {
  it.each([
    [{ ...monday7, weekday: 0 }, /weekday/],
    [{ ...monday7, weekday: 8 }, /weekday/],
    [{ ...monday7, weekday: 1.5 }, /weekday/],
    [{ ...monday7, startTime: '7:00' }, /startTime/],
    [{ ...monday7, startTime: '24:00' }, /startTime/],
    [{ ...monday7, startTime: '07:60' }, /startTime/],
    [{ ...monday7, durationMinutes: 5 }, /durationMinutes/],
    [{ ...monday7, durationMinutes: 181 }, /durationMinutes/],
    [{ ...monday7, durationMinutes: Number.NaN }, /durationMinutes/],
  ])('rechaza el horario inválido %j', (slot, msg) => {
    expect(() => assertValidSlot(slot)).toThrowError(
      expect.objectContaining({ code: 'SCHEDULE_INVALID', message: expect.stringMatching(msg) }),
    )
    expect(() => occurrencesBetween(slot, LA_PAZ, '2026-03-01', '2026-03-31')).toThrow()
  })

  it.each(['2026-13-01', '2026-02-30', '26-03-01', 'ayer', '', '2026-3-1'])(
    'rechaza la fecha inválida %j',
    (d) => {
      expect(() => occurrencesBetween(monday7, LA_PAZ, d, '2026-12-31')).toThrowError(
        expect.objectContaining({ code: 'SCHEDULE_INVALID' }),
      )
    },
  )

  it('rechaza rango invertido y rangos de más de 400 días', () => {
    expect(() => occurrencesBetween(monday7, LA_PAZ, '2026-03-10', '2026-03-09')).toThrow(/posterior/)
    expect(() => occurrencesBetween(monday7, LA_PAZ, '2026-01-01', '2027-03-01')).toThrow(/400/)
    expect(occurrencesBetween(monday7, LA_PAZ, '2026-01-01', '2027-02-04').length).toBeGreaterThan(50) // 399 días: ok
  })

  it('rechaza zonas horarias inexistentes', () => {
    expect(() => assertValidTimezone('Marte/Olimpo')).toThrowError(
      expect.objectContaining({ code: 'SCHEDULE_INVALID' }),
    )
    expect(() => occurrencesBetween(monday7, 'Marte/Olimpo', '2026-03-01', '2026-03-31')).toThrow()
    expect(() => assertValidTimezone(LA_PAZ)).not.toThrow()
  })
})

describe('localDateOf', () => {
  it('convierte un instante UTC a la fecha local del estudio', () => {
    expect(localDateOf(new Date('2026-03-10T02:00:00Z'), LA_PAZ)).toBe('2026-03-09') // 22:00 del día anterior
    expect(localDateOf(new Date('2026-03-10T04:00:00Z'), LA_PAZ)).toBe('2026-03-10') // 00:00 local
    expect(localDateOf(new Date('2026-03-10T03:59:59.999Z'), LA_PAZ)).toBe('2026-03-09')
  })
})

describe('occurrencesBetween: propiedades', () => {
  it('siempre ordenadas, separadas por 7 días locales, sin repetidos y dentro del rango', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 7 }),
        fc.integer({ min: 0, max: 23 }),
        fc.integer({ min: 0, max: 59 }),
        fc.integer({ min: 0, max: 700 }),
        fc.integer({ min: 0, max: 300 }),
        fc.constantFrom(LA_PAZ, NY, 'Europe/Madrid', 'Pacific/Auckland'),
        (weekday, h, m, offset, span, tz) => {
          const from = addDays('2025-01-01', offset)
          const to = addDays(from, span)
          const slot = {
            weekday,
            startTime: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
            durationMinutes: 50,
          }
          const out = occurrencesBetween(slot, tz, from, to)
          expect(new Set(out.map((o) => o.localDate)).size).toBe(out.length)
          out.forEach((o, i) => {
            expect(o.localDate >= from && o.localDate <= to).toBe(true)
            expect(o.endsAt.getTime() - o.startsAt.getTime()).toBe(50 * 60_000)
            if (i > 0) expect(addDays((out[i - 1] as (typeof out)[number]).localDate, 7)).toBe(o.localDate)
          })
        },
      ),
      { numRuns: 200 },
    )
  })
})

describe('localInstant / weekdayOf (clases sueltas)', () => {
  it('Bolivia: 2026-03-10 07:00 local = 11:00 UTC', () => {
    expect(iso(localInstant('2026-03-10', '07:00', LA_PAZ))).toBe('2026-03-10T11:00:00.000Z')
  })

  it('weekdayOf: 2026-03-09 es lunes (1) y 2026-03-15 domingo (7)', () => {
    expect(weekdayOf('2026-03-09')).toBe(1)
    expect(weekdayOf('2026-03-15')).toBe(7)
  })

  it('DST (Nueva York): hueco corre hacia adelante y hora ambigua usa la primera pasada', () => {
    expect(iso(localInstant('2026-03-08', '02:30', NY))).toBe('2026-03-08T07:30:00.000Z') // 03:30 EDT
    expect(iso(localInstant('2026-11-01', '01:30', NY))).toBe('2026-11-01T05:30:00.000Z') // 1.ª pasada (EDT)
  })

  it('coincide con occurrencesBetween para el mismo día y hora (cualquier zona/fecha)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1500 }),
        fc.integer({ min: 0, max: 23 }),
        fc.integer({ min: 0, max: 59 }),
        fc.constantFrom(LA_PAZ, NY, 'Europe/Madrid'),
        (offset, h, m, tz) => {
          const date = addDays('2025-01-01', offset)
          const time = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
          const [occ] = occurrencesBetween(
            { weekday: weekdayOf(date), startTime: time, durationMinutes: 50 },
            tz,
            date,
            date,
          )
          expect(iso(localInstant(date, time, tz))).toBe(iso((occ as { startsAt: Date }).startsAt))
        },
      ),
    )
  })

  it.each([
    ['2026-02-30', '07:00'],
    ['2026-13-01', '07:00'],
    ['hoy', '07:00'],
    ['2026-03-10', '25:00'],
    ['2026-03-10', '7:00'],
  ])('rechaza %s %s', (d, t) => {
    expect(() => localInstant(d, t, LA_PAZ)).toThrow()
  })
  it('rechaza zona inválida', () => {
    expect(() => localInstant('2026-03-10', '07:00', 'Marte/Olimpo')).toThrow()
  })
})
