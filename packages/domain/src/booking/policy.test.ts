import { describe, expect, it } from 'vitest'
import { DomainError } from '../errors'
import { assertBookable, assertValidPolicy, assertWithinAdvance, cancellationOutcome } from './policy'

const startsAt = new Date('2026-03-10T11:00:00Z') // 07:00 en La Paz (UTC−4)
const policy = { freeCancelHoursBefore: 6 }
const at = (iso: string) => new Date(iso)

describe('política de cancelación', () => {
  it('con más de 6 h de anticipación devuelve el crédito', () => {
    expect(cancellationOutcome(startsAt, at('2026-03-10T04:00:00Z'), policy)).toBe('refund')
  })

  it('justo en el límite (exactamente 6 h) todavía cuenta como a tiempo', () => {
    expect(cancellationOutcome(startsAt, at('2026-03-10T05:00:00Z'), policy)).toBe('refund')
  })

  it('un milisegundo después del límite ya es tarde', () => {
    expect(cancellationOutcome(startsAt, at('2026-03-10T05:00:00.001Z'), policy)).toBe('forfeit')
  })

  it('cancelar poco antes del inicio pierde el crédito', () => {
    expect(cancellationOutcome(startsAt, at('2026-03-10T10:59:59Z'), policy)).toBe('forfeit')
  })

  it('después del inicio no se puede cancelar', () => {
    expect(() => cancellationOutcome(startsAt, startsAt, policy)).toThrowError(
      expect.objectContaining({ code: 'BOOKING_SESSION_STARTED' }),
    )
  })

  it('con ventana 0 se devuelve hasta el último instante antes del inicio', () => {
    expect(cancellationOutcome(startsAt, at('2026-03-10T10:59:59.999Z'), { freeCancelHoursBefore: 0 })).toBe(
      'refund',
    )
  })

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('rechaza una ventana inválida (%s)', (h) => {
    expect(() => assertValidPolicy({ freeCancelHoursBefore: h })).toThrow(DomainError)
  })

  it('assertBookable: se puede reservar antes del inicio y no al inicio ni después', () => {
    expect(() => assertBookable(startsAt, at('2026-03-10T10:59:59Z'))).not.toThrow()
    expect(() => assertBookable(startsAt, startsAt)).toThrow(DomainError)
    expect(() => assertBookable(startsAt, at('2026-03-10T12:00:00Z'))).toThrow(DomainError)
  })
})

describe('límite de anticipación', () => {
  const now = new Date('2026-03-01T12:00:00Z')
  const plusDays = (d: number, extraMs = 0) => new Date(now.getTime() + d * 86_400_000 + extraMs)

  it('permite hasta el límite exacto (14 días) y rechaza un milisegundo más', () => {
    expect(() => assertWithinAdvance(plusDays(14), now, 14)).not.toThrow()
    expect(() => assertWithinAdvance(plusDays(14, 1), now, 14)).toThrowError(
      expect.objectContaining({ code: 'BOOKING_TOO_FAR' }),
    )
  })

  it('una clase cercana siempre se puede reservar', () => {
    expect(() => assertWithinAdvance(plusDays(0, 60_000), now, 14)).not.toThrow()
  })

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('rechaza una política inválida (%s)', (d) => {
    expect(() => assertWithinAdvance(plusDays(1), now, d)).toThrowError(
      expect.objectContaining({ code: 'POLICY_INVALID' }),
    )
  })
})
