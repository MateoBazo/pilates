import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { type WeekSession, weekDays } from './week'

const TZ = 'America/La_Paz' // UTC-4, sin horario de verano
const NOW = new Date('2026-03-09T12:00:00Z') // lun 9 mar, 08:00 local
const at = (iso: string, id = iso): WeekSession => ({
  id,
  title: 'Reformer',
  startsAt: new Date(iso),
  available: 3,
  capacity: 10,
})

describe('weekDays', () => {
  it('devuelve 7 días consecutivos desde hoy, aunque no haya clases', () => {
    const days = weekDays(NOW, TZ, [])
    expect(days.map((d) => d.key)).toEqual([
      '2026-03-09',
      '2026-03-10',
      '2026-03-11',
      '2026-03-12',
      '2026-03-13',
      '2026-03-14',
      '2026-03-15',
    ])
    expect(days.every((d) => d.sessions.length === 0)).toBe(true)
  })

  it('marca solo el primer día como «hoy» y rotula día y fecha', () => {
    const days = weekDays(NOW, TZ, [])
    expect(days.map((d) => d.isToday)).toEqual([true, false, false, false, false, false, false])
    expect(days[0]).toMatchObject({ weekday: 'Lun', date: '9 mar' })
    expect(days[6]).toMatchObject({ weekday: 'Dom', date: '15 mar' })
  })

  it('ubica cada clase en SU día local y las ordena por hora', () => {
    const late = at('2026-03-10T23:00:00Z', 'late') // 19:00 del mar 10
    const early = at('2026-03-10T11:00:00Z', 'early') // 07:00 del mar 10
    const other = at('2026-03-12T11:00:00Z', 'other')
    const days = weekDays(NOW, TZ, [late, other, early])
    expect(days[1]?.sessions.map((s) => s.id)).toEqual(['early', 'late'])
    expect(days[3]?.sessions.map((s) => s.id)).toEqual(['other'])
  })

  it('usa la zona del estudio: 01:00 UTC del mar 10 todavía es lunes 9 a las 21:00 locales', () => {
    const days = weekDays(NOW, TZ, [at('2026-03-10T01:00:00Z', 'noche')])
    expect(days[0]?.sessions.map((s) => s.id)).toEqual(['noche'])
    expect(days[1]?.sessions).toEqual([])
  })

  it('deja fuera lo que cae después de la semana', () => {
    const days = weekDays(NOW, TZ, [at('2026-03-17T11:00:00Z', 'lejos')])
    expect(days.flatMap((d) => d.sessions)).toHaveLength(0)
  })

  it('respeta la cantidad de días pedida', () => {
    expect(weekDays(NOW, TZ, [], 3)).toHaveLength(3)
    expect(weekDays(NOW, TZ, [], 14)).toHaveLength(14)
  })

  it('propiedad: nunca pierde ni repite clases dentro de la ventana, y los días son únicos y crecientes', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 7 * 24 * 60 - 1 }),
        fc.array(fc.integer({ min: 0, max: 6 * 24 * 60 }), { maxLength: 30 }),
        (nowOffsetMin, offsetsMin) => {
          const now = new Date(NOW.getTime() + nowOffsetMin * 60_000)
          const sessions = offsetsMin.map((m, i) =>
            at(new Date(now.getTime() + m * 60_000).toISOString(), `s${i}`),
          )
          const days = weekDays(now, TZ, sessions)
          const keys = days.map((d) => d.key)
          expect(new Set(keys).size).toBe(7)
          expect([...keys].sort()).toEqual(keys)
          const placed = days.flatMap((d) => d.sessions.map((s) => s.id))
          expect(new Set(placed).size).toBe(placed.length)
          // todas están a menos de 6 días + 1 min: caen dentro de los 7 días calendario
          expect(placed.sort()).toEqual(sessions.map((s) => s.id).sort())
        },
      ),
    )
  })
})
