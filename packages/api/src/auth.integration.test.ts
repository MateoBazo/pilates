import {
  seedPurchase,
  seedResources,
  seedSession,
  startTestDatabase,
  type TestDatabase,
} from '@pilates/db/testing'
import { fixedClock } from '@pilates/domain'
import { memoryNotifier, type Notifier, smtpNotifier } from '@pilates/notifications'
import { startTestSmtp } from '@pilates/notifications/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  type AuthDeps,
  authenticate,
  bootstrapOwner,
  createStaffUser,
  logout,
  registerCustomer,
  requestLoginCode,
  requireActor,
  setUserActiveStatus,
  verifyLoginCode,
} from './auth'
import { cancelBooking, reserveSeat } from './booking'
import { actorFor, coachActor, frontDeskActor } from './test-actors'

const SECRET = 'secreto-de-prueba-con-mas-de-32-caracteres!!'
const T0 = new Date('2026-03-09T12:00:00Z')

let db: TestDatabase
let n = 0
const email = () => `persona${++n}@ejemplo.com`

beforeAll(async () => {
  db = await startTestDatabase()
})
afterAll(async () => {
  await db?.stop()
})

function ctx() {
  const clock = fixedClock(T0)
  const notifier = memoryNotifier()
  const deps: AuthDeps = { sql: db.sql, clock, notifier, secret: SECRET }
  return { deps, clock, notifier }
}

const reg = (e: string) => ({ email: e, fullName: 'Ana Pérez', phone: '+591 7000-0000', consent: true })
const code = async (c: ReturnType<typeof ctx>, e: string) => {
  const v = c.notifier.lastCodeFor(e)
  if (!v) throw new Error('no se envió ningún código')
  return v
}
const count = async (table: string, where = 'true') => {
  const [r] = await db.sql.unsafe<{ n: number }[]>(`select count(*)::int as n from ${table} where ${where}`)
  return r?.n ?? 0
}

describe('registro e ingreso de clientes (E2E #1)', () => {
  it('registra, envía un código, inicia sesión y la sesión identifica al cliente', async () => {
    const c = ctx()
    const e = email()
    expect(await registerCustomer(c.deps, reg(e))).toEqual({ status: 'code_sent' })
    expect(c.notifier.sent).toHaveLength(1)

    const login = await verifyLoginCode(c.deps, e, await code(c, e))
    expect(login.actor.role).toBe('customer')
    expect(login.actor.customerId).toBeTruthy()
    expect(login.expiresAt.toISOString()).toBe('2026-04-08T12:00:00.000Z') // 30 días

    expect(await authenticate(c.deps, login.token)).toEqual(login.actor)

    // El cliente quedó guardado con su consentimiento y teléfono normalizado
    const [row] =
      await db.sql`select phone, consent_at, email from customer where id = ${login.actor.customerId as string}`
    expect(row?.phone).toBe('+59170000000')
    expect(row?.consent_at).toEqual(T0)
    expect(row?.email).toBe(e)
  })

  it('normaliza el email (mayúsculas y espacios) al registrar y al ingresar', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(`  ${e.toUpperCase()} `))
    const login = await verifyLoginCode(c.deps, ` ${e.toUpperCase()}`, await code(c, e))
    expect(login.actor.role).toBe('customer')
  })

  it('en la base NO queda ni el código ni el token, solo sus hashes', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    const otp = await code(c, e)
    const login = await verifyLoginCode(c.deps, e, otp)
    const challenges = await db.sql`select code_hash from otp_challenge where email = ${e}`
    expect(challenges.every((r) => r.code_hash !== otp && !String(r.code_hash).includes(otp))).toBe(true)
    const sessions = await db.sql`select token_hash from session where user_id = ${login.actor.userId}`
    expect(sessions).toHaveLength(1)
    expect(sessions[0]?.token_hash).not.toBe(login.token)
    expect(login.token.length).toBeGreaterThanOrEqual(43) // 256 bits en base64url
  })

  it.each([
    ['sin consentimiento', { consent: false }, 'AUTH_CONSENT_REQUIRED'],
    ['email inválido', { email: 'no-es-email' }, 'AUTH_INVALID_INPUT'],
    ['nombre vacío', { fullName: '   ' }, 'AUTH_INVALID_INPUT'],
    ['teléfono inválido', { phone: 'abc' }, 'AUTH_INVALID_INPUT'],
    ['teléfono demasiado corto', { phone: '123' }, 'AUTH_INVALID_INPUT'],
  ])('rechaza el registro: %s, sin crear nada ni enviar códigos', async (_n, patch, errCode) => {
    const c = ctx()
    const e = email()
    await expect(registerCustomer(c.deps, { ...reg(e), ...patch })).rejects.toMatchObject({ code: errCode })
    expect(await count('app_user', `email = '${e}'`)).toBe(0)
    expect(c.notifier.sent).toHaveLength(0)
  })

  it('registrar un email que ya existe NO duplica nada: solo envía un código de acceso', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    await verifyLoginCode(c.deps, e, await code(c, e)) // la cuenta nace al verificar el correo
    c.clock.advance(1000)
    expect(await registerCustomer(c.deps, { ...reg(e), fullName: 'Otra Persona' })).toEqual({
      status: 'code_sent',
    })
    expect(await count('app_user', `email = '${e}'`)).toBe(1)
    expect(await count('customer', `email = '${e}'`)).toBe(1)
    expect(await count('pending_registration', `email = '${e}'`)).toBe(0)
    expect(c.notifier.sent).toHaveLength(2)
    expect(c.notifier.sent[1]?.context).toEqual({ purpose: 'login' }) // código de ingreso, no de registro
    const [row] = await db.sql`select full_name from app_user where email = ${e}`
    expect(row?.full_name).toBe('Ana Pérez') // los datos del segundo intento NO pisan la cuenta
  })
})

describe('códigos de acceso', () => {
  /** Cuenta ya creada (correo verificado con su primer código) y un código de INGRESO nuevo pendiente. */
  async function registered() {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    await verifyLoginCode(c.deps, e, await code(c, e))
    c.clock.advance(1000)
    await requestLoginCode(c.deps, e)
    return { c, e, otp: await code(c, e) }
  }

  it('no revela si un email existe: misma respuesta y sin envío para un email desconocido', async () => {
    const c = ctx()
    expect(await requestLoginCode(c.deps, email())).toEqual({ status: 'code_sent' })
    expect(c.notifier.sent).toHaveLength(0)
  })

  it('un código incorrecto falla con mensaje genérico y no abre sesión', async () => {
    const { c, e, otp } = await registered()
    const wrong = otp === '00000000' ? '11111111' : '00000000'
    const [u] = await db.sql`select id from app_user where email = ${e}`
    const before = await count('session', `user_id = '${u?.id}'`) // la sesión del registro
    await expect(verifyLoginCode(c.deps, e, wrong)).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' })
    expect(await count('session', `user_id = '${u?.id}'`)).toBe(before) // sin sesiones nuevas
  })

  it('un código mal formado (no son 8 dígitos) se rechaza y también cuenta como intento fallido', async () => {
    // Cada código mal formado consume un intento: se reparten en dos cuentas para no llegar al bloqueo (5).
    const groups = [
      ['', 'abcdefgh', '123456', '1234567'],
      ['123456789', '1234 5678', '１２３４５６７８'],
    ]
    for (const group of groups) {
      const { c, e } = await registered()
      for (const bad of group) {
        await expect(verifyLoginCode(c.deps, e, bad)).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' })
      }
    }
  })

  it('vence a los 10 minutos', async () => {
    const { c, e, otp } = await registered()
    c.clock.advance(10 * 60_000)
    await expect(verifyLoginCode(c.deps, e, otp)).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' })
  })

  it('9 min 59 s después todavía sirve', async () => {
    const { c, e, otp } = await registered()
    c.clock.advance(10 * 60_000 - 1000)
    await expect(verifyLoginCode(c.deps, e, otp)).resolves.toMatchObject({ token: expect.any(String) })
  })

  it('es de un solo uso', async () => {
    const { c, e, otp } = await registered()
    await verifyLoginCode(c.deps, e, otp)
    await expect(verifyLoginCode(c.deps, e, otp)).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' })
  })

  it('tras 5 intentos fallidos se bloquea, incluso con el código correcto; uno nuevo lo desbloquea', async () => {
    const { c, e, otp } = await registered()
    const wrong = otp === '00000000' ? '11111111' : '00000000'
    for (let i = 0; i < 5; i++) {
      await expect(verifyLoginCode(c.deps, e, wrong)).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' })
    }
    await expect(verifyLoginCode(c.deps, e, otp)).rejects.toMatchObject({ code: 'AUTH_CODE_LOCKED' })
    await requestLoginCode(c.deps, e)
    await expect(verifyLoginCode(c.deps, e, await code(c, e))).resolves.toMatchObject({
      token: expect.any(String),
    })
  })

  it('al pedir un código nuevo, el anterior deja de servir', async () => {
    const { c, e, otp } = await registered()
    c.clock.advance(1000)
    await requestLoginCode(c.deps, e)
    const fresh = await code(c, e)
    if (fresh !== otp)
      await expect(verifyLoginCode(c.deps, e, otp)).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' })
    await expect(verifyLoginCode(c.deps, e, fresh)).resolves.toBeTruthy()
  })

  it('sin ningún código pedido, verificar falla igual (sin revelar nada)', async () => {
    const c = ctx()
    await expect(verifyLoginCode(c.deps, email(), '123456')).rejects.toMatchObject({
      code: 'AUTH_INVALID_CODE',
    })
  })

  it('límite de pedidos: 5 por ventana de 15 min, también para emails que no existen', async () => {
    for (const exists of [true, false]) {
      const c = ctx()
      const e = email()
      if (exists) await registerCustomer(c.deps, reg(e)) // consume 1 pedido
      const already = exists ? 1 : 0
      for (let i = already; i < 5; i++) await requestLoginCode(c.deps, e)
      await expect(requestLoginCode(c.deps, e)).rejects.toMatchObject({ code: 'AUTH_RATE_LIMITED' })
      c.clock.advance(15 * 60_000 + 1000)
      await expect(requestLoginCode(c.deps, e)).resolves.toEqual({ status: 'code_sent' })
    }
  })

  it('exige un secreto de al menos 32 caracteres', async () => {
    const c = ctx()
    await expect(requestLoginCode({ ...c.deps, secret: 'corto' }, email())).rejects.toThrow(/32 caracteres/)
  })

  it('un código de un usuario desactivado no abre sesión', async () => {
    const { c, e, otp } = await registered()
    await db.sql`update app_user set active = false where email = ${e}`
    await expect(verifyLoginCode(c.deps, e, otp)).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' })
  })
})

describe('verificación del correo al registrarse', () => {
  it('registrarse NO crea la cuenta: solo guarda un registro pendiente y envía el código de verificación', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    expect(await count('app_user', `email = '${e}'`)).toBe(0)
    expect(await count('customer', `email = '${e}'`)).toBe(0)
    expect(await count('pending_registration', `email = '${e}'`)).toBe(1)
    expect(c.notifier.sent).toHaveLength(1)
    expect(c.notifier.sent[0]?.context).toEqual({ purpose: 'register', fullName: 'Ana Pérez' })
  })

  it('con un código incorrecto no nace ninguna cuenta ni sesión', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    const otp = await code(c, e)
    await expect(
      verifyLoginCode(c.deps, e, otp === '12345678' ? '87654321' : '12345678'),
    ).rejects.toMatchObject({
      code: 'AUTH_INVALID_CODE',
    })
    expect(await count('app_user', `email = '${e}'`)).toBe(0)
    expect(await count('customer', `email = '${e}'`)).toBe(0)
  })

  it('con el código correcto nace la cuenta con el correo verificado, el consentimiento y la sesión abierta', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    const login = await verifyLoginCode(c.deps, e, await code(c, e))
    expect(login.actor.role).toBe('customer')
    const [u] = await db.sql`select email_verified_at, customer_id from app_user where email = ${e}`
    expect(u?.email_verified_at).toEqual(T0)
    const [cu] = await db.sql`select consent_at, full_name from customer where id = ${u?.customer_id}`
    expect(cu?.consent_at).toEqual(T0)
    expect(cu?.full_name).toBe('Ana Pérez')
    expect(await count('pending_registration', `email = '${e}'`)).toBe(0)
    expect(await authenticate(c.deps, login.token)).toEqual(login.actor)
  })

  it('el código de registro es de un solo uso: repetirlo no crea una segunda cuenta ni sesión', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    const otp = await code(c, e)
    await verifyLoginCode(c.deps, e, otp)
    await expect(verifyLoginCode(c.deps, e, otp)).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' })
    expect(await count('app_user', `email = '${e}'`)).toBe(1)
  })

  it('vence a los 10 minutos: no nace la cuenta y se puede volver a registrar', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    const old = await code(c, e)
    c.clock.advance(10 * 60_000)
    await expect(verifyLoginCode(c.deps, e, old)).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' })
    expect(await count('app_user', `email = '${e}'`)).toBe(0)
    await registerCustomer(c.deps, reg(e))
    await expect(verifyLoginCode(c.deps, e, await code(c, e))).resolves.toBeTruthy()
  })

  it('SUPLANTACIÓN: quien registra el correo de otra persona con datos falsos no deja nada guardado', async () => {
    const c = ctx()
    const victima = email()
    // El atacante usa el correo de la víctima con datos inventados. No recibe el código (le llega a la víctima).
    await registerCustomer(c.deps, {
      email: victima,
      fullName: 'Mallory Falsa',
      phone: '+59160000000',
      consent: true,
    })
    const codigoAtacante = await code(c, victima)
    expect(await count('app_user', `email = '${victima}'`)).toBe(0)

    // La víctima se registra de verdad: su intento reemplaza al del atacante.
    c.clock.advance(1000)
    await registerCustomer(c.deps, {
      email: victima,
      fullName: 'Valeria Real',
      phone: '+59170000000',
      consent: true,
    })
    const codigoVictima = await code(c, victima)

    // El código del atacante ya no sirve
    if (codigoAtacante !== codigoVictima) {
      await expect(verifyLoginCode(c.deps, victima, codigoAtacante)).rejects.toMatchObject({
        code: 'AUTH_INVALID_CODE',
      })
    }
    await verifyLoginCode(c.deps, victima, codigoVictima)
    const [cu] = await db.sql`select full_name, phone from customer where email = ${victima}`
    expect(cu).toMatchObject({ full_name: 'Valeria Real', phone: '+59170000000' })
  })

  it('el correo de registro dice A NOMBRE DE QUIÉN se crea la cuenta (para que el dueño del correo lo reconozca)', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, { ...reg(e), fullName: 'Valeria Real' })
    expect(c.notifier.sent[0]?.context.fullName).toBe('Valeria Real')
  })

  it('un código de INGRESO no sirve para crear cuentas: pedirlo para un email con registro pendiente no la crea', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    const registerCode = await code(c, e)
    c.clock.advance(1000)
    await requestLoginCode(c.deps, e) // no hay cuenta → no se envía nada, pero es el código más reciente
    await expect(verifyLoginCode(c.deps, e, registerCode)).rejects.toMatchObject({
      code: 'AUTH_INVALID_CODE',
    })
    expect(await count('app_user', `email = '${e}'`)).toBe(0)
  })

  it('una cuenta del equipo queda verificada en su primer ingreso', async () => {
    const c = ctx()
    const e = email()
    const userId = crypto.randomUUID()
    await db.sql`insert into app_user (id, email, full_name, role) values (${userId}, ${e}, 'Coach', 'coach')`
    const [before] = await db.sql`select email_verified_at from app_user where id = ${userId}`
    expect(before?.email_verified_at).toBeNull()
    await requestLoginCode(c.deps, e)
    await verifyLoginCode(c.deps, e, await code(c, e))
    const [after] = await db.sql`select email_verified_at from app_user where id = ${userId}`
    expect(after?.email_verified_at).toEqual(T0)
  })
})

describe('el código es difícil de obtener', () => {
  it('son de 8 dígitos, aleatorios y distintos entre sí', async () => {
    const c = ctx()
    const codes = new Set<string>()
    for (let i = 0; i < 120; i++) {
      const e = email()
      await registerCustomer(c.deps, reg(e))
      const otp = await code(c, e)
      expect(otp).toMatch(/^\d{8}$/)
      codes.add(otp)
    }
    expect(codes.size).toBeGreaterThan(115) // colisiones posibles pero rarísimas (1 en 100 millones por par)
    // Sin patrón obvio: no son consecutivos ni repetidos
    const sorted = [...codes].map(Number).sort((a, b) => a - b)
    const gaps = sorted.slice(1).map((v, i) => v - (sorted[i] as number))
    expect(Math.min(...gaps)).toBeGreaterThan(1)
  })

  it('los ceros a la izquierda se conservan (no se pierden por tratarlo como número)', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer({ ...c.deps, generateCode: () => '00000042' }, reg(e))
    expect(await code(c, e)).toBe('00000042')
    await expect(verifyLoginCode(c.deps, e, '42')).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' })
    await expect(verifyLoginCode(c.deps, e, '00000042')).resolves.toBeTruthy()
  })

  /** Cuenta ya creada, sin códigos pendientes. */
  async function account() {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    await verifyLoginCode(c.deps, e, await code(c, e))
    c.clock.advance(1000)
    return { c, e }
  }
  const wrongCode = (otp: string) => (otp === '00000000' ? '11111111' : '00000000')

  it('PEDIR UN CÓDIGO NUEVO NO REINICIA LOS INTENTOS: 10 fallos por hora por email, sumando todos sus códigos', async () => {
    const { c, e } = await account()
    for (let round = 0; round < 2; round++) {
      await requestLoginCode(c.deps, e)
      const bad = wrongCode(await code(c, e))
      for (let i = 0; i < 5; i++) {
        await expect(verifyLoginCode(c.deps, e, bad)).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' })
      }
      c.clock.advance(1000)
    }
    // 10 fallos acumulados: el siguiente código, aunque sea el CORRECTO, ni se evalúa
    await requestLoginCode(c.deps, e)
    const good = await code(c, e)
    await expect(verifyLoginCode(c.deps, e, good)).rejects.toMatchObject({ code: 'AUTH_CODE_LOCKED' })
    const [ch] =
      await db.sql`select attempts, consumed_at from otp_challenge where email = ${e} order by seq desc limit 1`
    expect(ch?.attempts).toBe(0) // no se evaluó
    expect(ch?.consumed_at).toBeNull() // no se consumió

    // Pasada la hora, el dueño legítimo vuelve a entrar con un código nuevo
    c.clock.advance(60 * 60_000)
    await requestLoginCode(c.deps, e)
    await expect(verifyLoginCode(c.deps, e, await code(c, e))).resolves.toBeTruthy()
  })

  it('con el presupuesto agotado el atacante no recibe ninguna señal: acierte o no, el error es el mismo', async () => {
    const { c, e } = await account()
    for (let round = 0; round < 2; round++) {
      await requestLoginCode(c.deps, e)
      const bad = wrongCode(await code(c, e))
      for (let i = 0; i < 5; i++) await verifyLoginCode(c.deps, e, bad).catch(() => {})
      c.clock.advance(1000)
    }
    await requestLoginCode(c.deps, e)
    const good = await code(c, e)
    const a = await verifyLoginCode(c.deps, e, good).catch((x: unknown) => x)
    const b = await verifyLoginCode(c.deps, e, wrongCode(good)).catch((x: unknown) => x)
    expect((a as Error).message).toBe((b as Error).message)
    expect(a).toMatchObject({ code: 'AUTH_CODE_LOCKED' })
    expect(b).toMatchObject({ code: 'AUTH_CODE_LOCKED' })
  })

  it('LÍMITE POR IP: quien falla 20 veces contra distintos emails queda bloqueado, otra IP no', async () => {
    const attacker = '203.0.113.7'
    const accounts = []
    for (let i = 0; i < 5; i++) accounts.push(await account())
    for (const { c, e } of accounts) {
      await requestLoginCode(c.deps, e)
      const bad = wrongCode(await code(c, e))
      for (let i = 0; i < 4; i++) {
        await expect(verifyLoginCode(c.deps, e, bad, { ip: attacker })).rejects.toMatchObject({
          code: 'AUTH_INVALID_CODE',
        })
      }
    }
    // 20 fallos desde la misma IP. Una víctima NUEVA con su código válido:
    const victim = await account()
    await requestLoginCode(victim.c.deps, victim.e)
    const goodCode = await code(victim.c, victim.e)
    await expect(verifyLoginCode(victim.c.deps, victim.e, goodCode, { ip: attacker })).rejects.toMatchObject({
      code: 'AUTH_CODE_LOCKED',
    })
    // …pero el dueño legítimo, desde otra IP, entra sin problema
    await expect(
      verifyLoginCode(victim.c.deps, victim.e, goodCode, { ip: '198.51.100.9' }),
    ).resolves.toBeTruthy()
  })

  it('LÍMITE POR IP de pedidos: 20 códigos por ventana desde la misma IP, aunque sean emails distintos', async () => {
    const c = ctx()
    const ip = '203.0.113.50'
    for (let i = 0; i < 20; i++) await requestLoginCode(c.deps, email(), { ip })
    await expect(requestLoginCode(c.deps, email(), { ip })).rejects.toMatchObject({
      code: 'AUTH_RATE_LIMITED',
    })
    await expect(registerCustomer(c.deps, reg(email()), { ip })).rejects.toMatchObject({
      code: 'AUTH_RATE_LIMITED',
    })
    // Otra IP no se ve afectada; y pasada la ventana, la misma IP vuelve a poder
    await expect(requestLoginCode(c.deps, email(), { ip: '203.0.113.51' })).resolves.toBeTruthy()
    c.clock.advance(15 * 60_000 + 1000)
    await expect(requestLoginCode(c.deps, email(), { ip })).resolves.toBeTruthy()
  })

  it('una IP inválida o gigante se ignora sin romper nada', async () => {
    const c = ctx()
    await expect(requestLoginCode(c.deps, email(), { ip: 'x'.repeat(500) })).resolves.toBeTruthy()
    await expect(requestLoginCode(c.deps, email(), { ip: '   ' })).resolves.toBeTruthy()
  })
})

describe('sesiones', () => {
  async function loggedIn() {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    const login = await verifyLoginCode(c.deps, e, await code(c, e))
    return { c, e, login }
  }

  it('vence a los 30 días exactos', async () => {
    const { c, login } = await loggedIn()
    c.clock.advance(30 * 86_400_000 - 1)
    expect(await authenticate(c.deps, login.token)).not.toBeNull()
    c.clock.advance(1)
    expect(await authenticate(c.deps, login.token)).toBeNull()
  })

  it('cerrar sesión la revoca', async () => {
    const { c, login } = await loggedIn()
    await logout(c.deps, login.token)
    expect(await authenticate(c.deps, login.token)).toBeNull()
  })

  it('tokens inventados, vacíos o gigantes no autentican (y no rompen nada)', async () => {
    const { c } = await loggedIn()
    for (const t of ['', 'x', 'a'.repeat(43), 'a'.repeat(5000), "' or 1=1 --"]) {
      expect(await authenticate(c.deps, t)).toBeNull()
    }
  })

  it('requireActor lanza AUTH_UNAUTHENTICATED sin sesión válida', async () => {
    const { c, login } = await loggedIn()
    await expect(requireActor(c.deps, undefined)).rejects.toMatchObject({ code: 'AUTH_UNAUTHENTICATED' })
    await expect(requireActor(c.deps, 'basura')).rejects.toMatchObject({ code: 'AUTH_UNAUTHENTICATED' })
    await expect(requireActor(c.deps, login.token)).resolves.toEqual(login.actor)
  })

  it('cada inicio de sesión crea un token distinto', async () => {
    const { c, e, login } = await loggedIn()
    await requestLoginCode(c.deps, e)
    const second = await verifyLoginCode(c.deps, e, await code(c, e))
    expect(second.token).not.toBe(login.token)
    expect(await authenticate(c.deps, login.token)).not.toBeNull() // la primera sigue activa
  })
})

describe('equipo del estudio', () => {
  async function team() {
    const c = ctx()
    // Se inserta directo: bootstrapOwner solo puede correr una vez por instalación (se prueba aparte).
    const userId = crypto.randomUUID()
    await db.sql`insert into app_user (id, email, full_name, role) values (${userId}, ${email()}, 'Dueña', 'owner')`
    const owner = { userId, role: 'owner' as const }
    return { c, owner }
  }

  it('el primer owner se crea una sola vez por instalación', async () => {
    // Base separada: en la compartida ya hay owners de otros tests
    const fresh = await startTestDatabase()
    try {
      const deps: AuthDeps = {
        sql: fresh.sql,
        clock: fixedClock(T0),
        notifier: memoryNotifier(),
        secret: SECRET,
      }
      await bootstrapOwner(deps, { email: 'dueno@estudio.bo', fullName: 'Dueño' })
      await expect(
        bootstrapOwner(deps, { email: 'otro@estudio.bo', fullName: 'Otro' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    } finally {
      await fresh.stop()
    }
  })

  it('el owner crea admin, coach y recepción, y ellos pueden ingresar con código', async () => {
    const { c, owner } = await team()
    for (const role of ['admin', 'coach', 'front_desk'] as const) {
      const e = email()
      await createStaffUser(c.deps, owner, { email: e, fullName: `Persona ${role}`, role })
      await requestLoginCode(c.deps, e)
      const login = await verifyLoginCode(c.deps, e, await code(c, e))
      expect(login.actor.role).toBe(role)
      expect(login.actor.customerId).toBeUndefined()
    }
  })

  it('un admin crea coach y recepción, pero NO admin ni owner', async () => {
    const { c, owner } = await team()
    const { userId } = await createStaffUser(c.deps, owner, {
      email: email(),
      fullName: 'Admin',
      role: 'admin',
    })
    const admin = { userId, role: 'admin' as const }
    await expect(
      createStaffUser(c.deps, admin, { email: email(), fullName: 'C', role: 'coach' }),
    ).resolves.toBeTruthy()
    await expect(
      createStaffUser(c.deps, admin, { email: email(), fullName: 'F', role: 'front_desk' }),
    ).resolves.toBeTruthy()
    await expect(
      createStaffUser(c.deps, admin, { email: email(), fullName: 'A', role: 'admin' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      createStaffUser(c.deps, admin, { email: email(), fullName: 'O', role: 'owner' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('coach, recepción y clientes no pueden crear cuentas', async () => {
    const { c } = await team()
    for (const actor of [coachActor, frontDeskActor, actorFor('c-1')]) {
      await expect(
        createStaffUser(c.deps, actor, { email: email(), fullName: 'X', role: 'coach' }),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
    }
  })

  it('no se puede repetir un email', async () => {
    const { c, owner } = await team()
    const e = email()
    await createStaffUser(c.deps, owner, { email: e, fullName: 'A', role: 'coach' })
    await expect(
      createStaffUser(c.deps, owner, { email: e.toUpperCase(), fullName: 'B', role: 'coach' }),
    ).rejects.toMatchObject({
      code: 'AUTH_INVALID_INPUT',
    })
  })

  it('desactivar una cuenta cierra sus sesiones al instante y la bloquea; reactivar permite volver', async () => {
    const { c, owner } = await team()
    const e = email()
    await createStaffUser(c.deps, owner, { email: e, fullName: 'Coach', role: 'coach' })
    await requestLoginCode(c.deps, e)
    const login = await verifyLoginCode(c.deps, e, await code(c, e))
    expect(await authenticate(c.deps, login.token)).not.toBeNull()

    await setUserActiveStatus(c.deps, owner, login.actor.userId, false)
    expect(await authenticate(c.deps, login.token)).toBeNull()
    await requestLoginCode(c.deps, e)
    expect(c.notifier.sent.filter((m) => m.to === e)).toHaveLength(1) // no se envía código a cuentas inactivas

    await setUserActiveStatus(c.deps, owner, login.actor.userId, true)
    c.clock.advance(60_000)
    await requestLoginCode(c.deps, e)
    await expect(verifyLoginCode(c.deps, e, await code(c, e))).resolves.toBeTruthy()
  })

  it('nadie puede desactivarse a sí mismo, ni un admin a un owner', async () => {
    const { c, owner } = await team()
    await expect(setUserActiveStatus(c.deps, owner, owner.userId, false)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    const { userId } = await createStaffUser(c.deps, owner, {
      email: email(),
      fullName: 'Admin',
      role: 'admin',
    })
    await expect(
      setUserActiveStatus(c.deps, { userId, role: 'admin' }, owner.userId, false),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      setUserActiveStatus(c.deps, owner, '00000000-0000-4000-8000-000000000000', false),
    ).rejects.toMatchObject({ code: 'USER_NOT_FOUND' })
  })
})

describe('permisos en las reservas (E2E #8)', () => {
  const policy = { freeCancelHoursBefore: 6 }
  const CLASS_START = new Date('2026-03-10T11:00:00Z')

  async function scenario() {
    const c = ctx()
    const a = email()
    const b = email()
    await registerCustomer(c.deps, reg(a))
    await registerCustomer(c.deps, reg(b))
    const loginA = await verifyLoginCode(c.deps, a, await code(c, a))
    const loginB = await verifyLoginCode(c.deps, b, await code(c, b))
    const custA = loginA.actor.customerId as string
    const custB = loginB.actor.customerId as string
    for (const id of [custA, custB]) await seedPurchase(db.sql, id, 5, new Date('2026-06-01T00:00:00Z'), T0)
    const sessionId = await seedSession(db.sql, CLASS_START)
    const resources = await db.sql<{ id: string }[]>`select id from resource order by position`
    const [r1, r2] =
      resources.length >= 2
        ? resources
        : await seedResources(db.sql, 2).then((ids) => ids.map((id) => ({ id })))
    return { c, loginA, loginB, custA, custB, sessionId, r1: r1?.id as string, r2: r2?.id as string }
  }
  let k = 0
  const key = () => `perm-${++k}`
  const bookingDeps = (c: ReturnType<typeof ctx>) => ({ sql: db.sql, clock: c.clock })

  it('un cliente reserva para sí mismo usando el actor de SU sesión', async () => {
    const s = await scenario()
    const actor = await requireActor(s.c.deps, s.loginA.token)
    await expect(
      reserveSeat(bookingDeps(s.c), {
        actor,
        idempotencyKey: key(),
        customerId: s.custA,
        sessionId: s.sessionId,
        resourceId: s.r1,
      }),
    ).resolves.toMatchObject({ replayed: false })
  })

  it('un cliente NO puede reservar a nombre de otro: FORBIDDEN y nadie pierde créditos', async () => {
    const s = await scenario()
    await expect(
      reserveSeat(bookingDeps(s.c), {
        actor: s.loginA.actor,
        idempotencyKey: key(),
        customerId: s.custB,
        sessionId: s.sessionId,
        resourceId: s.r1,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await count('booking', `session_id = '${s.sessionId}'`)).toBe(0)
    expect(await count('credit_ledger', `customer_id = '${s.custB}' and kind = 'use'`)).toBe(0)
  })

  it('un cliente NO puede cancelar la reserva de otro: FORBIDDEN y la reserva queda intacta', async () => {
    const s = await scenario()
    const { bookingId } = await reserveSeat(bookingDeps(s.c), {
      actor: s.loginA.actor,
      idempotencyKey: key(),
      customerId: s.custA,
      sessionId: s.sessionId,
      resourceId: s.r1,
    })
    await expect(
      cancelBooking(bookingDeps(s.c), { actor: s.loginB.actor, bookingId, policy }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const [row] = await db.sql`select status from booking where id = ${bookingId}`
    expect(row?.status).toBe('confirmed')
  })

  it('el dueño de la reserva sí puede cancelarla', async () => {
    const s = await scenario()
    const { bookingId } = await reserveSeat(bookingDeps(s.c), {
      actor: s.loginA.actor,
      idempotencyKey: key(),
      customerId: s.custA,
      sessionId: s.sessionId,
      resourceId: s.r1,
    })
    await expect(
      cancelBooking(bookingDeps(s.c), { actor: s.loginA.actor, bookingId, policy }),
    ).resolves.toEqual({ outcome: 'refund' })
  })

  it('recepción reserva y cancela por cualquier cliente', async () => {
    const s = await scenario()
    const { bookingId } = await reserveSeat(bookingDeps(s.c), {
      actor: frontDeskActor,
      idempotencyKey: key(),
      customerId: s.custB,
      sessionId: s.sessionId,
      resourceId: s.r2,
    })
    await expect(
      cancelBooking(bookingDeps(s.c), { actor: frontDeskActor, bookingId, policy }),
    ).resolves.toEqual({ outcome: 'refund' })
  })

  it('el coach no puede reservar ni cancelar', async () => {
    const s = await scenario()
    await expect(
      reserveSeat(bookingDeps(s.c), {
        actor: coachActor,
        idempotencyKey: key(),
        customerId: s.custA,
        sessionId: s.sessionId,
        resourceId: s.r1,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const { bookingId } = await reserveSeat(bookingDeps(s.c), {
      actor: s.loginA.actor,
      idempotencyKey: key(),
      customerId: s.custA,
      sessionId: s.sessionId,
      resourceId: s.r1,
    })
    await expect(
      cancelBooking(bookingDeps(s.c), { actor: coachActor, bookingId, policy }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('un cliente con la sesión cerrada ya no puede actuar (no hay actor)', async () => {
    const s = await scenario()
    await logout(s.c.deps, s.loginA.token)
    await expect(requireActor(s.c.deps, s.loginA.token)).rejects.toMatchObject({
      code: 'AUTH_UNAUTHENTICATED',
    })
  })

  it('un actor "customer" sin customerId asociado no puede reservar a nombre de nadie', async () => {
    const s = await scenario()
    await expect(
      reserveSeat(bookingDeps(s.c), {
        actor: { userId: 'x', role: 'customer' },
        idempotencyKey: key(),
        customerId: s.custA,
        sessionId: s.sessionId,
        resourceId: s.r1,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})

describe('envío real del código por SMTP (E2E #1 con correo de verdad)', () => {
  it('registro → el correo llega por SMTP → el código del correo inicia sesión', async () => {
    const smtp = await startTestSmtp({ user: 'reservas@pilatesbo.bo', pass: 'clave-segura' })
    try {
      const notifier = smtpNotifier(
        {
          host: '127.0.0.1',
          port: smtp.port,
          security: 'starttls',
          user: 'reservas@pilatesbo.bo',
          pass: 'clave-segura',
          from: 'PilatesBO <reservas@pilatesbo.bo>',
          tls: { rejectUnauthorized: false },
        },
        { studioName: 'PilatesBO', otpTtlMinutes: 10 },
      )
      const deps: AuthDeps = { sql: db.sql, clock: fixedClock(T0), notifier, secret: SECRET }
      const e = email()
      await registerCustomer(deps, reg(e))

      expect(smtp.messages).toHaveLength(1)
      const mail = smtp.messages[0]
      expect(mail?.to).toMatchObject({ text: e })
      // El cliente lee el código del correo, no de un atajo de prueba
      const otp = /\b(\d{8})\b/.exec(mail?.text ?? '')?.[1]
      expect(otp).toBeDefined()
      expect(mail?.subject).toContain(otp as string)
      expect(mail?.subject).toContain('verificar tu correo') // correo de REGISTRO, no de ingreso
      expect(mail?.text).toContain('a nombre de Ana Pérez')

      const login = await verifyLoginCode(deps, e, otp as string)
      expect(login.actor.role).toBe('customer')
    } finally {
      await smtp.stop()
    }
  })

  it('un email que no existe no recibe correo (y el servidor no se entera)', async () => {
    const smtp = await startTestSmtp({ user: 'u', pass: 'p' })
    try {
      const notifier = smtpNotifier(
        {
          host: '127.0.0.1',
          port: smtp.port,
          security: 'starttls',
          user: 'u',
          pass: 'p',
          from: 'a@b.co',
          tls: { rejectUnauthorized: false },
        },
        { studioName: 'X', otpTtlMinutes: 10 },
      )
      await requestLoginCode({ sql: db.sql, clock: fixedClock(T0), notifier, secret: SECRET }, email())
      expect(smtp.messages).toHaveLength(0)
    } finally {
      await smtp.stop()
    }
  })

  it('si el correo está caído, el usuario NO ve el error (no se filtra qué emails existen) pero el operador sí', async () => {
    const e = email()
    const errors: unknown[] = []
    const broken: Notifier = {
      async sendOtp() {
        throw new Error('SMTP caído')
      },
    }
    const deps: AuthDeps = {
      sql: db.sql,
      clock: fixedClock(T0),
      notifier: broken,
      secret: SECRET,
      onNotifyError: (x) => errors.push(x),
    }
    // Mismo resultado para un email con cuenta que para uno sin cuenta
    const good: AuthDeps = { ...deps, notifier: memoryNotifier() }
    await registerCustomer(good, reg(e))
    await verifyLoginCode(
      good,
      e,
      (good.notifier as ReturnType<typeof memoryNotifier>).lastCodeFor(e) as string,
    )
    await expect(requestLoginCode(deps, e)).resolves.toEqual({ status: 'code_sent' })
    await expect(requestLoginCode(deps, email())).resolves.toEqual({ status: 'code_sent' })
    expect(errors).toHaveLength(1) // solo falló el envío real (el email existente)
    expect((errors[0] as Error).message).toBe('SMTP caído')
  })
})
