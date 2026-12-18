import { describe, expect, it } from 'vitest'
import { fixedClock, systemClock } from './clock'

describe('Clock', () => {
  it('fixedClock devuelve siempre la hora inicial hasta que se avanza', () => {
    const clock = fixedClock('2026-01-15T12:00:00Z')
    expect(clock.now().toISOString()).toBe('2026-01-15T12:00:00.000Z')
    expect(clock.now().toISOString()).toBe('2026-01-15T12:00:00.000Z')
  })

  it('advance mueve el reloj en milisegundos', () => {
    const clock = fixedClock('2026-01-15T12:00:00Z')
    clock.advance(60_000)
    expect(clock.now().toISOString()).toBe('2026-01-15T12:01:00.000Z')
  })

  it('cada now() devuelve una instancia nueva (no se puede mutar el reloj desde fuera)', () => {
    const clock = fixedClock('2026-01-15T12:00:00Z')
    clock.now().setFullYear(1999)
    expect(clock.now().getUTCFullYear()).toBe(2026)
  })

  it('systemClock devuelve una fecha cercana a la real', () => {
    expect(Math.abs(systemClock.now().getTime() - Date.now())).toBeLessThan(1000)
  })
})
