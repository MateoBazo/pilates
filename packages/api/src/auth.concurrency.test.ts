import { startTestDatabase, type TestDatabase } from '@pilates/db/testing'
import { fixedClock } from '@pilates/domain'
import { memoryNotifier } from '@pilates/notifications'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type AuthDeps, registerCustomer, requestLoginCode, verifyLoginCode } from './auth'

/** Concurrencia del acceso: fuerza bruta en paralelo, doble canje del mismo código, ráfagas de pedidos. */
const SECRET = 'secreto-de-prueba-con-mas-de-32-caracteres!!'
const ROUNDS = 8
let db: TestDatabase
let n = 0

beforeAll(async () => {
  db = await startTestDatabase()
})
afterAll(async () => {
  await db?.stop()
})

async function setup() {
  const notifier = memoryNotifier()
  const deps: AuthDeps = { sql: db.sql, clock: fixedClock('2026-03-09T12:00:00Z'), notifier, secret: SECRET }
  const email = `conc${++n}@ejemplo.com`
  await registerCustomer(deps, { email, fullName: 'Ana', phone: '70000000', consent: true })
  const otp = notifier.lastCodeFor(email) as string
  return { deps, email, otp }
}

describe('concurrencia del acceso', () => {
  it('registro: 10 intentos simultáneos sobre el mismo email dejan UN registro pendiente y respetan el límite', async () => {
    for (let r = 0; r < ROUNDS; r++) {
      const notifier = memoryNotifier()
      const deps: AuthDeps = {
        sql: db.sql,
        clock: fixedClock('2026-03-09T12:00:00Z'),
        notifier,
        secret: SECRET,
      }
      const email = `reg${++n}@ejemplo.com`
      const results = await Promise.allSettled(
        Array.from({ length: 10 }, (_, i) =>
          registerCustomer(deps, { email, fullName: `Persona ${i}`, phone: '70000000', consent: true }),
        ),
      )
      expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(5) // límite de pedidos por email
      const [p] = await db.sql<
        { n: number }[]
      >`select count(*)::int as n from pending_registration where email = ${email}`
      expect(p?.n).toBe(1)
      const [u] = await db.sql<
        { n: number }[]
      >`select count(*)::int as n from app_user where email = ${email}`
      expect(u?.n).toBe(0) // nada de cuentas sin verificar
    }
  })

  it('registro: el mismo código de verificación canjeado 8 veces a la vez crea exactamente UNA cuenta', async () => {
    for (let r = 0; r < ROUNDS; r++) {
      const { deps, email, otp } = await setup()
      const results = await Promise.allSettled(
        Array.from({ length: 8 }, () => verifyLoginCode(deps, email, otp)),
      )
      expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
      const [c] = await db.sql<
        { n: number }[]
      >`select count(*)::int as n from customer where email = ${email}`
      const [u] = await db.sql<
        { n: number }[]
      >`select count(*)::int as n from app_user where email = ${email}`
      expect([c?.n, u?.n]).toEqual([1, 1])
    }
  })

  it('el MISMO código canjeado 8 veces a la vez abre exactamente 1 sesión', async () => {
    for (let r = 0; r < ROUNDS; r++) {
      const { deps, email, otp } = await setup()
      const results = await Promise.allSettled(
        Array.from({ length: 8 }, () => verifyLoginCode(deps, email, otp)),
      )
      expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
      for (const x of results)
        if (x.status === 'rejected') expect(x.reason).toMatchObject({ code: 'AUTH_INVALID_CODE' })
      const [row] = await db.sql<{ n: number }[]>`
        select count(*)::int as n from session s join app_user u on u.id = s.user_id where u.email = ${email}`
      expect(row?.n).toBe(1)
    }
  })

  it('30 intentos de adivinar a la vez: nunca se permiten más de 5 fallos y el código correcto queda bloqueado', async () => {
    for (let r = 0; r < ROUNDS; r++) {
      const { deps, email, otp } = await setup()
      const wrong = Array.from({ length: 30 }, (_, i) => String(10000000 + i)).filter((g) => g !== otp)
      const results = await Promise.allSettled(wrong.map((g) => verifyLoginCode(deps, email, g)))
      expect(results.every((x) => x.status === 'rejected')).toBe(true)
      const [ch] = await db.sql<{ attempts: number }[]>`
        select attempts from otp_challenge where email = ${email} order by seq desc limit 1`
      expect(ch?.attempts).toBe(5) // exactamente el máximo: el resto fue rechazado como bloqueado
      await expect(verifyLoginCode(deps, email, otp)).rejects.toMatchObject({ code: 'AUTH_CODE_LOCKED' })
    }
  })

  it('15 pedidos de código a la vez: pasan exactamente los permitidos por la ventana', async () => {
    for (let r = 0; r < ROUNDS; r++) {
      const notifier = memoryNotifier()
      const deps: AuthDeps = {
        sql: db.sql,
        clock: fixedClock('2026-03-09T12:00:00Z'),
        notifier,
        secret: SECRET,
      }
      const email = `rafaga${++n}@ejemplo.com`
      const results = await Promise.allSettled(
        Array.from({ length: 15 }, () => requestLoginCode(deps, email)),
      )
      expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(5)
      for (const x of results)
        if (x.status === 'rejected') expect(x.reason).toMatchObject({ code: 'AUTH_RATE_LIMITED' })
    }
  })
})
