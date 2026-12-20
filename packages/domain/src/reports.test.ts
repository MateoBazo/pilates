import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { change, formatPercent, pointsChange, type SessionStat, summarizeSessions } from './reports'

const s = (over: Partial<SessionStat> = {}): SessionStat => ({
  status: 'scheduled',
  capacity: 10,
  booked: 0,
  attended: 0,
  noShow: 0,
  ...over,
})

describe('summarizeSessions', () => {
  it('sin clases: todo en 0 y porcentajes sin datos (null), no 0 %', () => {
    expect(summarizeSessions([])).toEqual({
      sessions: 0,
      cancelledSessions: 0,
      booked: 0,
      attended: 0,
      noShow: 0,
      occupancy: null,
      attendanceRate: null,
    })
  })

  it('ocupación = reservas / camillas; asistencia = asistió / (asistió + no vino)', () => {
    const r = summarizeSessions([s({ booked: 8, attended: 6, noShow: 2 }), s({ booked: 4, attended: 4 })])
    expect(r.occupancy).toBeCloseTo(12 / 20)
    expect(r.attendanceRate).toBeCloseTo(10 / 12)
    expect(r).toMatchObject({ sessions: 2, booked: 12, attended: 10, noShow: 2 })
  })

  it('las clases canceladas se cuentan aparte y NO entran en ocupación ni asistencia', () => {
    const r = summarizeSessions([
      s({ booked: 5, attended: 5 }),
      s({ status: 'cancelled', booked: 9, attended: 9, noShow: 9 }),
    ])
    expect(r).toMatchObject({ sessions: 2, cancelledSessions: 1, booked: 5, attended: 5, noShow: 0 })
    expect(r.occupancy).toBeCloseTo(0.5)
    expect(r.attendanceRate).toBe(1)
  })

  it('si todas están canceladas no hay ocupación ni asistencia', () => {
    const r = summarizeSessions([s({ status: 'cancelled' })])
    expect(r.occupancy).toBeNull()
    expect(r.attendanceRate).toBeNull()
  })

  it('clases futuras sin marcas: hay ocupación pero la asistencia queda sin datos', () => {
    const r = summarizeSessions([s({ booked: 3 })])
    expect(r.occupancy).toBeCloseTo(0.3)
    expect(r.attendanceRate).toBeNull()
  })

  it('propiedad: las fracciones siempre están en [0, 1] y los conteos suman bien', () => {
    // Datos posibles: nunca hay más reservas que camillas (lo garantiza el índice único de la base).
    const stat = fc
      .record({
        status: fc.constantFrom<'scheduled' | 'cancelled'>('scheduled', 'cancelled'),
        capacity: fc.integer({ min: 1, max: 20 }),
      })
      .chain((x) =>
        fc
          .integer({ min: 0, max: x.capacity })
          .chain((booked) =>
            fc
              .integer({ min: 0, max: booked })
              .chain((attended) =>
                fc
                  .integer({ min: 0, max: booked - attended })
                  .map((noShow) => ({ ...x, booked, attended, noShow })),
              ),
          ),
      )
    fc.assert(
      fc.property(fc.array(stat, { maxLength: 40 }), (stats) => {
        const r = summarizeSessions(stats)
        for (const f of [r.occupancy, r.attendanceRate]) {
          if (f !== null) {
            expect(f).toBeGreaterThanOrEqual(0)
            expect(f).toBeLessThanOrEqual(1)
          }
        }
        expect(r.sessions).toBe(stats.length)
        expect(r.cancelledSessions).toBe(stats.filter((x) => x.status === 'cancelled').length)
        expect(r.booked).toBe(stats.filter((x) => x.status === 'scheduled').reduce((t, x) => t + x.booked, 0))
      }),
    )
  })
})

describe('formatPercent', () => {
  it.each([
    [null, '—'],
    [0, '0 %'],
    [1, '100 %'],
    [0.734, '73 %'],
    [0.735, '74 %'],
  ])('%s → %s', (f, out) => expect(formatPercent(f)).toBe(out))
})

describe('change', () => {
  it('compara contra el período anterior', () => {
    expect(change(150, 100)).toMatchObject({ diff: 50, pct: 0.5, direction: 'up' })
    expect(change(50, 100)).toMatchObject({ diff: -50, pct: -0.5, direction: 'down' })
    expect(change(100, 100)).toMatchObject({ diff: 0, pct: 0, direction: 'flat' })
  })
  it('sin base de comparación no inventa un porcentaje', () => {
    expect(change(5, 0)).toMatchObject({ diff: 5, pct: null, direction: 'up' })
    expect(change(0, 0)).toMatchObject({ pct: null, direction: 'flat' })
  })
  it('propiedad: la diferencia es actual − anterior y la dirección sigue su signo', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1e6 }), fc.integer({ min: 0, max: 1e6 }), (a, b) => {
        const c = change(a, b)
        expect(c.diff).toBe(a - b)
        expect(c.direction).toBe(a > b ? 'up' : a < b ? 'down' : 'flat')
        expect(c.pct === null).toBe(b === 0)
      }),
    )
  })
  it('rechaza valores no finitos', () => {
    expect(() => change(Number.NaN, 1)).toThrow()
    expect(() => change(1, Number.POSITIVE_INFINITY)).toThrow()
  })
})

describe('pointsChange', () => {
  it('da puntos porcentuales o null si falta un dato', () => {
    expect(pointsChange(0.75, 0.5)).toBe(25)
    expect(pointsChange(0.4, 0.5)).toBe(-10)
    expect(pointsChange(null, 0.5)).toBeNull()
    expect(pointsChange(0.5, null)).toBeNull()
  })
})
