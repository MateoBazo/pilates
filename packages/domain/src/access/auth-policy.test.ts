import { describe, expect, it } from 'vitest'
import {
  type AuthPolicy,
  challengeExpiry,
  challengeState,
  defaultAuthPolicy,
  isRateLimited,
  isSessionActive,
  isValidEmail,
  normalizeEmail,
  rateWindowStart,
  sessionExpiry,
} from './auth-policy'

const p: AuthPolicy = defaultAuthPolicy
const T = new Date('2026-03-01T12:00:00Z')
const plus = (ms: number) => new Date(T.getTime() + ms)

describe('código OTP', () => {
  const fresh = { expiresAt: challengeExpiry(T, p), attempts: 0, consumedAt: null }

  it('vence a los 10 minutos exactos', () => {
    expect(challengeExpiry(T, p).toISOString()).toBe('2026-03-01T12:10:00.000Z')
    expect(challengeState(fresh, plus(10 * 60_000 - 1), p)).toBe('usable')
    expect(challengeState(fresh, plus(10 * 60_000), p)).toBe('expired')
  })

  it('se bloquea al llegar al máximo de intentos', () => {
    expect(challengeState({ ...fresh, attempts: 4 }, T, p)).toBe('usable')
    expect(challengeState({ ...fresh, attempts: 5 }, T, p)).toBe('locked')
  })

  it('un código ya usado nunca es utilizable, aunque no haya vencido', () => {
    expect(challengeState({ ...fresh, consumedAt: T }, T, p)).toBe('consumed')
  })

  it('prioridad: usado > vencido > bloqueado', () => {
    const c = { expiresAt: T, attempts: 9, consumedAt: T }
    expect(challengeState(c, plus(1), p)).toBe('consumed')
    expect(challengeState({ ...c, consumedAt: null }, plus(1), p)).toBe('expired')
  })
})

describe('límite de pedidos de código', () => {
  it('permite hasta 4 y bloquea desde el 5.º en la ventana', () => {
    expect(isRateLimited(4, p)).toBe(false)
    expect(isRateLimited(5, p)).toBe(true)
  })
  it('la ventana abarca los últimos 15 minutos', () => {
    expect(rateWindowStart(T, p).toISOString()).toBe('2026-03-01T11:45:00.000Z')
  })
})

describe('sesión', () => {
  it('dura 30 días', () => {
    expect(sessionExpiry(T, p).toISOString()).toBe('2026-03-31T12:00:00.000Z')
  })
  it('está activa si no venció ni fue revocada', () => {
    const s = { expiresAt: sessionExpiry(T, p), revokedAt: null }
    expect(isSessionActive(s, plus(1000))).toBe(true)
    expect(isSessionActive(s, s.expiresAt)).toBe(false)
    expect(isSessionActive({ ...s, revokedAt: T }, plus(1000))).toBe(false)
  })
})

describe('email', () => {
  it('normaliza espacios y mayúsculas', () => {
    expect(normalizeEmail('  Ana@Ejemplo.COM ')).toBe('ana@ejemplo.com')
  })
  it.each(['ana@ejemplo.com', 'a.b+c@sub.dominio.bo'])('acepta %s', (e) => expect(isValidEmail(e)).toBe(true))
  it.each(['', 'sin-arroba', 'a@b', 'a b@c.com', `${'x'.repeat(250)}@a.com`])('rechaza %s', (e) =>
    expect(isValidEmail(e)).toBe(false),
  )
})
