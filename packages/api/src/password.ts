import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

/**
 * Hash de contraseñas con scrypt (RFC 7914), integrado en Node: sin dependencias de terceros.
 * Formato guardado: `scrypt$N$r$p$sal$hash` — los parámetros viajan con el hash, así se puede subir el costo
 * más adelante sin invalidar las contraseñas existentes.
 *
 * Costo por defecto N=2^15, r=8, p=1 (≈32 MB y ~80 ms por intento), dentro de lo recomendado por OWASP.
 * La contraseña se normaliza a NFKC: "ñ" escrita como una letra o como n + tilde combinada es la misma.
 */
export interface PasswordCost {
  readonly N: number
  readonly r: number
  readonly p: number
}

export const defaultPasswordCost: PasswordCost = { N: 2 ** 15, r: 8, p: 1 }

const KEY_LENGTH = 32
const SALT_LENGTH = 16
const DUMMY_SALT = Buffer.alloc(SALT_LENGTH, 7)

function derive(password: string, salt: Buffer, cost: PasswordCost): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password.normalize('NFKC'),
      salt,
      KEY_LENGTH,
      { N: cost.N, r: cost.r, p: cost.p, maxmem: 256 * cost.N * cost.r },
      (err, key) => (err ? reject(err) : resolve(key)),
    )
  })
}

export async function hashPassword(
  password: string,
  cost: PasswordCost = defaultPasswordCost,
): Promise<string> {
  const salt = randomBytes(SALT_LENGTH)
  const key = await derive(password, salt, cost)
  return `scrypt$${cost.N}$${cost.r}$${cost.p}$${salt.toString('base64')}$${key.toString('base64')}`
}

interface Parsed {
  cost: PasswordCost
  salt: Buffer
  key: Buffer
}

function parse(stored: string): Parsed | null {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null
  const [N, r, p] = [Number(parts[1]), Number(parts[2]), Number(parts[3])]
  const salt = Buffer.from(parts[4] ?? '', 'base64')
  const key = Buffer.from(parts[5] ?? '', 'base64')
  const isPow2 = Number.isInteger(N) && N >= 2 ** 4 && N <= 2 ** 20 && (N & (N - 1)) === 0
  if (!isPow2 || !Number.isInteger(r) || r < 1 || r > 16 || !Number.isInteger(p) || p < 1 || p > 4)
    return null
  if (salt.length < 8 || key.length !== KEY_LENGTH) return null
  return { cost: { N, r, p }, salt, key }
}

/** `true` solo si coincide. Un hash ilegible o corrupto devuelve `false` (nunca lanza). */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parse(stored)
  if (!parsed) return false
  const candidate = await derive(password, parsed.salt, parsed.cost)
  return timingSafeEqual(candidate, parsed.key)
}

/**
 * Gasta el mismo tiempo que una verificación real. Se usa cuando el email no existe o no tiene contraseña,
 * para que medir cuánto tarda la respuesta no revele qué correos tienen cuenta.
 */
export async function burnPasswordCheck(
  password: string,
  cost: PasswordCost = defaultPasswordCost,
): Promise<void> {
  await derive(password, DUMMY_SALT, cost)
}
