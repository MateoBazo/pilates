import { describe, expect, it } from 'vitest'
import { assertStrongPassword, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from './password-policy'

const weakCode = { code: 'AUTH_WEAK_PASSWORD' }

describe('assertStrongPassword', () => {
  it.each([
    'correcto caballo bateria',
    'Tr0ub4dor&3xyz',
    'una frase larga y fácil de recordar',
    'cinco palabras al azar aquí',
  ])('acepta %j', (p) => {
    expect(() => assertStrongPassword(p)).not.toThrow()
  })

  it('el largo mínimo es de 10 caracteres exactos', () => {
    expect(PASSWORD_MIN_LENGTH).toBe(10)
    expect(() => assertStrongPassword('abcdefghi')).toThrowError(expect.objectContaining(weakCode)) // 9
    expect(() => assertStrongPassword('azulejo-x9')).not.toThrow() // 10
  })

  it('el largo máximo es 128 y se mide en caracteres, no en bytes', () => {
    expect(() =>
      assertStrongPassword(`${'ab'.repeat(32)}xyz1`.padEnd(PASSWORD_MAX_LENGTH, 'k')),
    ).not.toThrow()
    expect(() => assertStrongPassword('a1'.repeat(65))).toThrowError(expect.objectContaining(weakCode)) // 130
    // 10 emojis = 10 caracteres visibles aunque sean 20 unidades UTF-16: debe aceptarse
    expect(() => assertStrongPassword('🧘🏽🌿🌞🍃🌊🌻🍀🌙⭐')).not.toThrow()
  })

  it('no acepta solo espacios ni demasiado repetitiva', () => {
    expect(() => assertStrongPassword(' '.repeat(12))).toThrow()
    expect(() => assertStrongPassword('abababababab')).toThrowError(expect.objectContaining(weakCode))
    expect(() => assertStrongPassword('aaaaaaaaaaaa')).toThrow()
  })

  it.each(['1234567890', 'QWERTYUIOP', 'Contraseña', 'password123', 'Bolivia2026', 'PilatesBO123'])(
    'rechaza la contraseña común %j (sin importar mayúsculas)',
    (p) => {
      expect(() => assertStrongPassword(p)).toThrowError(expect.objectContaining(weakCode))
    },
  )

  it('no puede ser el correo ni su parte local, ni el nombre', () => {
    const ctx = { email: 'valeria.perez@gmail.com', fullName: 'Valeria Pérez Rojas' }
    expect(() => assertStrongPassword('valeria.perez@gmail.com', ctx)).toThrow(/correo/)
    expect(() => assertStrongPassword('VALERIAPEREZ', ctx)).toThrow(/correo/)
    expect(() => assertStrongPassword('valeria perez rojas', { fullName: 'Valeria Perez Rojas' })).toThrow(
      /nombre/,
    )
    expect(() => assertStrongPassword('otra cosa muy distinta', ctx)).not.toThrow()
  })

  it('un tipo que no es texto se rechaza sin romper', () => {
    expect(() => assertStrongPassword(undefined as unknown as string)).toThrowError(
      expect.objectContaining(weakCode),
    )
    expect(() => assertStrongPassword(12345678901234 as unknown as string)).toThrowError(
      expect.objectContaining(weakCode),
    )
  })

  it('el mensaje indica qué corregir y nunca incluye la contraseña', () => {
    try {
      assertStrongPassword('corta')
    } catch (e) {
      expect((e as Error).message).toMatch(/al menos 10/)
      expect((e as Error).message).not.toContain('corta')
    }
  })
})
