import { DomainError } from '../errors'

/**
 * Política de contraseñas (ADR-0003). Sigue la guía NIST SP 800-63B: lo que importa es el LARGO y que no sea
 * una contraseña conocida; no se exigen mayúsculas/símbolos (empujan a `Contrasena1!`). No se truncan ni
 * normalizan: se acepta cualquier carácter, incluidos espacios y emojis.
 */
export const PASSWORD_MIN_LENGTH = 10
/** Tope para que nadie nos haga procesar megabytes con un hash costoso. */
export const PASSWORD_MAX_LENGTH = 128

/** Las contraseñas más usadas en español e inglés, en minúscula. Son las primeras que prueba un atacante. */
const COMMON = new Set(
  [
    '1234567890',
    '0123456789',
    '12345678910',
    '123456789012',
    '1234567891',
    'qwertyuiop',
    'qwertyuiopasdf',
    'asdfghjkl1',
    'asdfghjklñ',
    'password1',
    'password12',
    'password123',
    'passw0rd123',
    'contraseña',
    'contrasena',
    'contrasena1',
    'contrasena12',
    'contrasena123',
    'contraseña123',
    'contraseña1',
    'micontraseña',
    'micontrasena',
    'bienvenido1',
    'bienvenida1',
    'iloveyou12',
    'iloveyou123',
    'te amo 1234',
    'teamo12345',
    'teamo123456',
    'abcdefghij',
    'abcd123456',
    'abc1234567',
    '1q2w3e4r5t',
    '1qaz2wsx3e',
    'letmein123',
    'welcome123',
    'admin12345',
    'administrador',
    'bolivia123',
    'bolivia2020',
    'bolivia2024',
    'bolivia2025',
    'bolivia2026',
    'lapaz12345',
    'cochabamba',
    'santacruz1',
    'pilates123',
    'pilates1234',
    'pilatesbo123',
    'pilatesbo1234',
    'pilatesbo12',
    'futbol1234',
    '1111111111',
    '0000000000',
    'aaaaaaaaaa',
  ].map((p) => p.toLowerCase()),
)

const weak = (msg: string) => new DomainError('AUTH_WEAK_PASSWORD', msg)

/** Lanza `AUTH_WEAK_PASSWORD` si la contraseña no cumple. El mensaje dice QUÉ corregir, nunca revela reglas internas. */
export function assertStrongPassword(
  password: string,
  context: { email?: string; fullName?: string } = {},
): void {
  if (typeof password !== 'string') throw weak('Contraseña inválida')
  // Se mide en caracteres visibles (puntos de código), no en unidades UTF-16.
  const length = [...password].length
  if (length < PASSWORD_MIN_LENGTH)
    throw weak(`La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`)
  if (length > PASSWORD_MAX_LENGTH)
    throw weak(`La contraseña no puede superar ${PASSWORD_MAX_LENGTH} caracteres`)
  if (password.trim().length === 0) throw weak('La contraseña no puede ser solo espacios')

  const lower = password.toLowerCase()
  if (COMMON.has(lower)) throw weak('Esa contraseña es demasiado común. Elige otra')
  if (new Set(lower).size <= 2) throw weak('La contraseña es demasiado repetitiva')

  const email = context.email?.trim().toLowerCase()
  if (email) {
    const local = email.split('@')[0] ?? ''
    if (
      lower === email ||
      (local.length >= 4 && lower.replace(/[^a-z0-9ñ]/g, '') === local.replace(/[^a-z0-9ñ]/g, ''))
    ) {
      throw weak('La contraseña no puede ser tu correo')
    }
  }
  const name = context.fullName?.trim().toLowerCase().replace(/\s+/g, '')
  if (name && name.length >= 6 && lower.replace(/\s+/g, '') === name) {
    throw weak('La contraseña no puede ser tu nombre')
  }
}
