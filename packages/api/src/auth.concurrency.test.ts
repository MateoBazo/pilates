import { startTestDatabase, type TestDatabase } from '@pilates/db/testing'
import { fixedClock } from '@pilates/domain'
import { memoryNotifier } from '@pilates/notifications'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  type AuthDeps,
  completeRegistration,
  login,
  registerCustomer,
  requestPasswordReset,
  resetPassword,
} from './auth'

/** Concurrencia del acceso: fuerza bruta en paralelo, doble canje del mismo código, ráfagas de pedidos. */
const SECRET = 'secreto-de-prueba-con-mas-de-32-caracteres!!'
const PASSWORD = 'correcto caballo bateria'
const NEW_PASSWORD = 'otra clave bien larga 2026'
const FAST = { N: 2 ** 4, r: 8, p: 1 }
const ROUNDS = 8
let db: TestDatabase
let n = 0

beforeAll(async () => {
  db = await startTestDatabase()
})
afterAll(async () => {
  await db?.stop()
})

function newDeps(): AuthDeps & { notifier: ReturnType<typeof memoryNotifier> } {
  const notifier = memoryNotifier()
  return {
    sql: db.sql,
    clock: fixedClock('2026-03-09T12:00:00Z'),
    notifier,
    secret: SECRET,
    passwordCost: FAST,
  }
}
const input = (email: string, extra: Record<string, string> = {}) => ({
  email,
  fullName: 'Ana',
  phone: '70000000',
  password: PASSWORD,
  consent: true,
  ...extra,
})

/** Registro pendiente con su código (todavía NO hay cuenta). */
async function pending() {
  const deps = newDeps()
  const email = `conc${++n}@ejemplo.com`
  await registerCustomer(deps, input(email))
  return { deps, email, otp: deps.notifier.lastCodeFor(email) as string }
}

/** Cuenta ya creada, lista para ingresar o restablecer. */
async function account() {
  const { deps, email, otp } = await pending()
  await completeRegistration(deps, email, otp)
  return { deps, email }
}

const count = async (table: string, email: string) => {
  const [r] = await db.sql.unsafe<{ n: number }[]>(
    `select count(*)::int as n from ${table} where email = '${email}'`,
  )
  return r?.n ?? 0
}

describe('concurrencia del acceso', () => {
  it('registro: 10 intentos simultáneos sobre el mismo email dejan UN registro pendiente y respetan el límite', async () => {
    for (let r = 0; r < ROUNDS; r++) {
      const deps = newDeps()
      const email = `reg${++n}@ejemplo.com`
      const results = await Promise.allSettled(
        Array.from({ length: 10 }, (_, i) =>
          registerCustomer(deps, input(email, { fullName: `Persona ${i}` })),
        ),
      )
      expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(5) // límite de pedidos por email
      expect(await count('pending_registration', email)).toBe(1)
      expect(await count('app_user', email)).toBe(0) // nada de cuentas sin verificar
    }
  })

  it('registro: el mismo código de verificación canjeado 8 veces a la vez crea exactamente UNA cuenta y UNA sesión', async () => {
    for (let r = 0; r < ROUNDS; r++) {
      const { deps, email, otp } = await pending()
      const results = await Promise.allSettled(
        Array.from({ length: 8 }, () => completeRegistration(deps, email, otp)),
      )
      expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
      for (const x of results) {
        if (x.status === 'rejected') expect(x.reason).toMatchObject({ code: 'AUTH_INVALID_CODE' })
      }
      expect([await count('customer', email), await count('app_user', email)]).toEqual([1, 1])
      const [row] = await db.sql<{ n: number }[]>`
        select count(*)::int as n from session s join app_user u on u.id = s.user_id where u.email = ${email}`
      expect(row?.n).toBe(1)
    }
  })

  it('restablecer: el mismo código canjeado 8 veces a la vez cambia la contraseña UNA sola vez', async () => {
    for (let r = 0; r < ROUNDS; r++) {
      const { deps, email } = await account()
      await requestPasswordReset(deps, email)
      const otp = deps.notifier.lastCodeFor(email) as string
      const results = await Promise.allSettled(
        Array.from({ length: 8 }, (_, i) => resetPassword(deps, email, otp, `${NEW_PASSWORD} ${i}`)),
      )
      expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
      // Exactamente una de las 8 contraseñas quedó como la válida
      const winners = await Promise.allSettled(
        Array.from({ length: 8 }, (_, i) => login(deps, email, `${NEW_PASSWORD} ${i}`)),
      )
      expect(winners.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
    }
  })

  it('30 intentos de adivinar el código a la vez: nunca más de 5 fallos y el correcto queda bloqueado', async () => {
    for (let r = 0; r < ROUNDS; r++) {
      const { deps, email, otp } = await pending()
      const wrong = Array.from({ length: 30 }, (_, i) => String(10000000 + i)).filter((g) => g !== otp)
      const results = await Promise.allSettled(wrong.map((g) => completeRegistration(deps, email, g)))
      expect(results.every((x) => x.status === 'rejected')).toBe(true)
      const [ch] = await db.sql<{ attempts: number }[]>`
        select attempts from otp_challenge where email = ${email} order by seq desc limit 1`
      expect(ch?.attempts).toBe(5) // exactamente el máximo: el resto fue rechazado como bloqueado
      await expect(completeRegistration(deps, email, otp)).rejects.toMatchObject({ code: 'AUTH_CODE_LOCKED' })
      expect(await count('app_user', email)).toBe(0)
    }
  })

  it('30 contraseñas adivinadas a la vez: el presupuesto es de 10 fallos por hora y la correcta queda bloqueada', async () => {
    for (let r = 0; r < ROUNDS; r++) {
      const { deps, email } = await account()
      const results = await Promise.allSettled(
        Array.from({ length: 30 }, (_, i) => login(deps, email, `intento equivocado número ${i}`)),
      )
      expect(results.every((x) => x.status === 'rejected')).toBe(true)
      const [row] = await db.sql<{ n: number }[]>`
        select count(*)::int as n from auth_attempt where kind = 'login_fail' and email = ${email}`
      expect(row?.n).toBe(10) // ni uno más: el email se serializa, el 11º ya ve el presupuesto agotado
      await expect(login(deps, email, PASSWORD)).rejects.toMatchObject({ code: 'AUTH_LOGIN_LOCKED' })
    }
  })

  it('ingresar con la contraseña correcta 8 veces a la vez abre 8 sesiones distintas sin errores', async () => {
    const { deps, email } = await account()
    const results = await Promise.all(Array.from({ length: 8 }, () => login(deps, email, PASSWORD)))
    expect(new Set(results.map((x) => x.token)).size).toBe(8)
  })

  it('15 pedidos de código a la vez: pasan exactamente los permitidos por la ventana', async () => {
    for (let r = 0; r < ROUNDS; r++) {
      const deps = newDeps()
      const email = `rafaga${++n}@ejemplo.com`
      const results = await Promise.allSettled(
        Array.from({ length: 15 }, () => requestPasswordReset(deps, email)),
      )
      expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(5)
      for (const x of results) {
        if (x.status === 'rejected') expect(x.reason).toMatchObject({ code: 'AUTH_RATE_LIMITED' })
      }
    }
  })
})
