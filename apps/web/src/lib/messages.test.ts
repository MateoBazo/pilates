import { DomainError } from '@pilates/domain'
import { describe, expect, it } from 'vitest'
import { GENERIC_ERROR, knownErrorCodes, userMessage } from './messages'

describe('userMessage', () => {
  it('todo código de dominio tiene un mensaje en español, sin signos técnicos', () => {
    expect(knownErrorCodes.length).toBeGreaterThan(15)
    for (const code of knownErrorCodes) {
      const text = userMessage(new DomainError(code, 'mensaje interno que NO debe verse'))
      expect(text.length).toBeGreaterThan(10)
      expect(text).not.toContain('mensaje interno')
      expect(text).not.toMatch(/[A-Z]+_[A-Z_]+/) // nada tipo CODIGO_INTERNO
    }
  })

  it('un error que no es de dominio NO filtra su texto (SQL, rutas, etc.)', () => {
    const leaked = new Error(
      'duplicate key value violates unique constraint "booking_resource_active_uq" at /srv/app',
    )
    expect(userMessage(leaked)).toBe(GENERIC_ERROR)
    expect(userMessage('texto')).toBe(GENERIC_ERROR)
    expect(userMessage(null)).toBe(GENERIC_ERROR)
    expect(userMessage(undefined)).toBe(GENERIC_ERROR)
  })

  it('el mensaje de código incorrecto no distingue entre inexistente, vencido o ya usado', () => {
    expect(userMessage(new DomainError('AUTH_INVALID_CODE', 'x'))).toMatch(/incorrecto o ya venci/)
  })
})
