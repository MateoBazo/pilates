import { describe, expect, it } from 'vitest'
import { dayKey, formatBob, formatDay, formatTime } from './format'

const LA_PAZ = 'America/La_Paz'

describe('formato en la zona del estudio', () => {
  it('la hora se muestra en La Paz (UTC−4), no en UTC', () => {
    expect(formatTime(new Date('2026-03-09T11:00:00Z'), LA_PAZ)).toBe('07:00')
    expect(formatTime(new Date('2026-03-09T23:30:00Z'), LA_PAZ)).toBe('19:30')
  })

  it('medianoche local: 03:59 UTC sigue siendo el día anterior', () => {
    expect(dayKey(new Date('2026-03-10T03:59:00Z'), LA_PAZ)).toBe('2026-03-09')
    expect(dayKey(new Date('2026-03-10T04:00:00Z'), LA_PAZ)).toBe('2026-03-10')
  })

  it('el día se escribe en español y sin puntos', () => {
    const t = formatDay(new Date('2026-03-09T11:00:00Z'), LA_PAZ)
    expect(t).toMatch(/lun/i)
    expect(t).toMatch(/9/)
    expect(t).not.toContain('.')
  })

  it('dinero en bolivianos', () => {
    expect(formatBob(8000)).toBe('Bs 80')
    expect(formatBob(8050)).toBe('Bs 80.50')
    expect(formatBob(0)).toBe('Bs 0')
  })
})
