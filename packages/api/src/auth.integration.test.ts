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
  completeRegistration,
  createStaffUser,
  type LoginResult,
  login,
  logout,
  registerCustomer,
  requestPasswordReset,
  requireActor,
  resetPassword,
  setUserActiveStatus,
} from './auth'
import { cancelBooking, reserveSeat } from './booking'
import { verifyPassword } from './password'
import { actorFor, coachActor, frontDeskActor } from './test-actors'

const SECRET = 'secreto-de-prueba-con-mas-de-32-caracteres!!'
const T0 = new Date('2026-03-09T12:00:00Z')
const PASSWORD = 'correcto caballo bateria'
const NEW_PASSWORD = 'otra clave bien larga 2026'
/** Costo mínimo SOLO para que los tests sean rápidos; el real (2^15) se prueba en password.test.ts. */
const FAST = { N: 2 ** 4, r: 8, p: 1 }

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
  const deps: AuthDeps = { sql: db.sql, clock, notifier, secret: SECRET, passwordCost: FAST }
  return { deps, clock, notifier }
}
type Ctx = ReturnType<typeof ctx>

const reg = (e: string) => ({
  email: e,
  fullName: 'Ana Pérez',
  phone: '+591 7000-0000',
  password: PASSWORD,
  consent: true,
})
const code = async (c: Ctx, e: string) => {
  const v = c.notifier.lastCodeFor(e)
  if (!v) throw new Error('no se envió ningún código')
  return v
}
const count = async (table: string, where = 'true') => {
  const [r] = await db.sql.unsafe<{ n: number }[]>(`select count(*)::int as n from ${table} where ${where}`)
  return r?.n ?? 0
}
/** Registro completo: datos → código del correo → cuenta creada y sesión abierta. */
async function registered(c: Ctx, e: string, password = PASSWORD): Promise<LoginResult> {
  await registerCustomer(c.deps, { ...reg(e), password })
  return completeRegistration(c.deps, e, await code(c, e))
}
/** Cuenta ya creada, con el reloj un segundo adelante. */
async function account() {
  const c = ctx()
  const e = email()
  await registered(c, e)
  c.clock.advance(1000)
  return { c, e }
}
const wrongCode = (otp: string) => (otp === '00000000' ? '11111111' : '00000000')

describe('registro con verificación del correo', () => {
  it('registrarse NO crea la cuenta: guarda un registro pendiente y envía el código de verificación', async () => {
    const c = ctx()
    const e = email()
    expect(await registerCustomer(c.deps, reg(e))).toEqual({ status: 'code_sent' })
    expect(await count('app_user', `email = '${e}'`)).toBe(0)
    expect(await count('customer', `email = '${e}'`)).toBe(0)
    expect(await count('pending_registration', `email = '${e}'`)).toBe(1)
    expect(c.notifier.sent).toHaveLength(1)
    expect(c.notifier.sent[0]?.context).toEqual({ purpose: 'register', fullName: 'Ana Pérez' })
    // La contraseña nunca viaja en el correo
    expect(JSON.stringify(c.notifier.sent)).not.toContain(PASSWORD)
  })

  it('con el código correcto nace la cuenta: correo verificado, consentimiento, teléfono normalizado y sesión', async () => {
    const c = ctx()
    const e = email()
    const session = await registered(c, e)
    expect(session.actor.role).toBe('customer')
    expect(session.actor.customerId).toBeTruthy()
    expect(session.expiresAt.toISOString()).toBe('2026-04-08T12:00:00.000Z') // 30 días
    expect(await authenticate(c.deps, session.token)).toEqual(session.actor)

    const [u] = await db.sql`select email_verified_at, customer_id from app_user where email = ${e}`
    expect(u?.email_verified_at).toEqual(T0)
    const [cu] = await db.sql`select consent_at, full_name, phone from customer where id = ${u?.customer_id}`
    expect(cu).toMatchObject({ consent_at: T0, full_name: 'Ana Pérez', phone: '+59170000000' })
    expect(await count('pending_registration', `email = '${e}'`)).toBe(0)
  })

  it('la contraseña se guarda SOLO como hash scrypt (ni en la cuenta, ni en el registro pendiente)', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    const [pending] = await db.sql`select password_hash from pending_registration where email = ${e}`
    expect(String(pending?.password_hash)).toMatch(/^scrypt\$/)
    expect(String(pending?.password_hash)).not.toContain('caballo')
    await completeRegistration(c.deps, e, await code(c, e))
    const [u] = await db.sql`select password_hash from app_user where email = ${e}`
    expect(String(u?.password_hash)).toMatch(/^scrypt\$/)
    expect(String(u?.password_hash)).not.toContain('caballo')
    expect(await verifyPassword(PASSWORD, String(u?.password_hash))).toBe(true)
  })

  it('en la base NO queda ni el código ni el token, solo sus hashes', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    const otp = await code(c, e)
    const session = await completeRegistration(c.deps, e, otp)
    const challenges = await db.sql`select code_hash from otp_challenge where email = ${e}`
    expect(challenges.every((r) => r.code_hash !== otp && !String(r.code_hash).includes(otp))).toBe(true)
    const sessions = await db.sql`select token_hash from session where user_id = ${session.actor.userId}`
    expect(sessions).toHaveLength(1)
    expect(sessions[0]?.token_hash).not.toBe(session.token)
    expect(session.token.length).toBeGreaterThanOrEqual(43) // 256 bits en base64url
  })

  it('normaliza el email (mayúsculas y espacios) al registrar y al completar', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(`  ${e.toUpperCase()} `))
    const session = await completeRegistration(c.deps, ` ${e.toUpperCase()}`, await code(c, e))
    expect(session.actor.role).toBe('customer')
  })

  it.each([
    ['sin consentimiento', { consent: false }, 'AUTH_CONSENT_REQUIRED'],
    ['email inválido', { email: 'no-es-email' }, 'AUTH_INVALID_INPUT'],
    ['nombre vacío', { fullName: '   ' }, 'AUTH_INVALID_INPUT'],
    ['teléfono inválido', { phone: 'abc' }, 'AUTH_INVALID_INPUT'],
    ['teléfono demasiado corto', { phone: '123' }, 'AUTH_INVALID_INPUT'],
    ['contraseña corta', { password: 'corta' }, 'AUTH_WEAK_PASSWORD'],
    ['contraseña común', { password: 'password123' }, 'AUTH_WEAK_PASSWORD'],
    ['contraseña repetitiva', { password: 'aaaaaaaaaaaa' }, 'AUTH_WEAK_PASSWORD'],
    ['contraseña vacía', { password: '' }, 'AUTH_WEAK_PASSWORD'],
    ['contraseña gigante', { password: 'x1'.repeat(200) }, 'AUTH_WEAK_PASSWORD'],
  ])('rechaza el registro: %s, sin guardar nada ni enviar códigos', async (_n, patch, errCode) => {
    const c = ctx()
    const e = email()
    await expect(registerCustomer(c.deps, { ...reg(e), ...patch })).rejects.toMatchObject({ code: errCode })
    expect(await count('app_user', `email = '${e}'`)).toBe(0)
    expect(await count('pending_registration', `email = '${e}'`)).toBe(0)
    expect(c.notifier.sent).toHaveLength(0)
  })

  it('la contraseña no puede ser el propio correo', async () => {
    const c = ctx()
    const e = email()
    await expect(registerCustomer(c.deps, { ...reg(e), password: e })).rejects.toMatchObject({
      code: 'AUTH_WEAK_PASSWORD',
    })
  })

  it('un código incorrecto no crea la cuenta ni abre sesión', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    await expect(completeRegistration(c.deps, e, wrongCode(await code(c, e)))).rejects.toMatchObject({
      code: 'AUTH_INVALID_CODE',
    })
    expect(await count('app_user', `email = '${e}'`)).toBe(0)
    expect(await count('customer', `email = '${e}'`)).toBe(0)
  })

  it('el código es de un solo uso: repetirlo no crea una segunda cuenta ni sesión', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    const otp = await code(c, e)
    await completeRegistration(c.deps, e, otp)
    await expect(completeRegistration(c.deps, e, otp)).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' })
    expect(await count('app_user', `email = '${e}'`)).toBe(1)
  })

  it('vence a los 10 minutos: no nace la cuenta y se puede volver a registrar', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    const old = await code(c, e)
    c.clock.advance(10 * 60_000)
    await expect(completeRegistration(c.deps, e, old)).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' })
    expect(await count('app_user', `email = '${e}'`)).toBe(0)
    await registerCustomer(c.deps, reg(e))
    await expect(completeRegistration(c.deps, e, await code(c, e))).resolves.toBeTruthy()
  })

  it('SUPLANTACIÓN: quien registra el correo de otra persona no deja nada, y el último intento gana (con SU contraseña)', async () => {
    const c = ctx()
    const victima = email()
    await registerCustomer(c.deps, {
      email: victima,
      fullName: 'Mallory Falsa',
      phone: '+59160000000',
      password: 'clave del atacante 1234',
      consent: true,
    })
    const codigoAtacante = await code(c, victima)
    expect(await count('app_user', `email = '${victima}'`)).toBe(0)

    c.clock.advance(1000)
    await registerCustomer(c.deps, {
      email: victima,
      fullName: 'Valeria Real',
      phone: '+59170000000',
      password: PASSWORD,
      consent: true,
    })
    const codigoVictima = await code(c, victima)
    if (codigoAtacante !== codigoVictima) {
      await expect(completeRegistration(c.deps, victima, codigoAtacante)).rejects.toMatchObject({
        code: 'AUTH_INVALID_CODE',
      })
    }
    await completeRegistration(c.deps, victima, codigoVictima)
    const [cu] = await db.sql`select full_name, phone from customer where email = ${victima}`
    expect(cu).toMatchObject({ full_name: 'Valeria Real', phone: '+59170000000' })
    // La contraseña del atacante no sirve; la de la víctima sí
    await expect(login(c.deps, victima, 'clave del atacante 1234')).rejects.toMatchObject({
      code: 'AUTH_INVALID_CREDENTIALS',
    })
    await expect(login(c.deps, victima, PASSWORD)).resolves.toBeTruthy()
  })

  it('el correo de registro dice A NOMBRE DE QUIÉN se crea la cuenta', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, { ...reg(e), fullName: 'Valeria Real' })
    expect(c.notifier.sent[0]?.context.fullName).toBe('Valeria Real')
  })

  it('registrar un email que YA tiene cuenta no duplica ni pisa nada: solo envía un código de restablecer', async () => {
    const { c, e } = await account()
    expect(
      await registerCustomer(c.deps, { ...reg(e), fullName: 'Otra Persona', password: NEW_PASSWORD }),
    ).toEqual({ status: 'code_sent' })
    expect(await count('app_user', `email = '${e}'`)).toBe(1)
    expect(await count('customer', `email = '${e}'`)).toBe(1)
    expect(await count('pending_registration', `email = '${e}'`)).toBe(0)
    expect(c.notifier.sent.at(-1)?.context).toEqual({ purpose: 'reset' })
    const [row] = await db.sql`select full_name from app_user where email = ${e}`
    expect(row?.full_name).toBe('Ana Pérez')
    // La contraseña del segundo intento NO reemplaza a la original
    await expect(login(c.deps, e, NEW_PASSWORD)).rejects.toMatchObject({ code: 'AUTH_INVALID_CREDENTIALS' })
    await expect(login(c.deps, e, PASSWORD)).resolves.toBeTruthy()
  })

  it('un código de restablecer NO sirve para completar un registro (cada código es de un solo propósito)', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    const registerCode = await code(c, e)
    c.clock.advance(1000)
    await requestPasswordReset(c.deps, e) // no hay cuenta: no se envía, pero es el código más reciente
    await expect(completeRegistration(c.deps, e, registerCode)).rejects.toMatchObject({
      code: 'AUTH_INVALID_CODE',
    })
    expect(await count('app_user', `email = '${e}'`)).toBe(0)
  })
})

describe('ingreso con contraseña', () => {
  it('con la contraseña correcta abre sesión y la sesión identifica al cliente', async () => {
    const { c, e } = await account()
    const s = await login(c.deps, e, PASSWORD)
    expect(s.actor.role).toBe('customer')
    expect(s.actor.customerId).toBeTruthy()
    expect(s.expiresAt.getTime()).toBe(c.clock.now().getTime() + 30 * 86_400_000)
    expect(await authenticate(c.deps, s.token)).toEqual(s.actor)
  })

  it('normaliza el email y distingue mayúsculas de la contraseña', async () => {
    const { c, e } = await account()
    await expect(login(c.deps, `  ${e.toUpperCase()} `, PASSWORD)).resolves.toBeTruthy()
    await expect(login(c.deps, e, PASSWORD.toUpperCase())).rejects.toMatchObject({
      code: 'AUTH_INVALID_CREDENTIALS',
    })
    await expect(login(c.deps, e, `${PASSWORD} `)).rejects.toMatchObject({ code: 'AUTH_INVALID_CREDENTIALS' })
  })

  it('la "ñ" escrita de dos formas es la misma contraseña (NFKC)', async () => {
    const c = ctx()
    const e = email()
    await registered(c, e, 'contraseña muy larga')
    await expect(login(c.deps, e, 'contraseña muy larga')).resolves.toBeTruthy()
  })

  it('contraseña incorrecta, correo inexistente y cuenta sin contraseña: MISMO error y MISMO mensaje', async () => {
    const { c, e } = await account()
    const staffEmail = email()
    await db.sql`insert into app_user (id, email, full_name, role) values (${crypto.randomUUID()}, ${staffEmail}, 'Sin clave', 'coach')`
    const errs = await Promise.all([
      login(c.deps, e, 'no es esta contraseña').catch((x: unknown) => x),
      login(c.deps, email(), PASSWORD).catch((x: unknown) => x),
      login(c.deps, staffEmail, PASSWORD).catch((x: unknown) => x),
      login(c.deps, 'no-es-email', PASSWORD).catch((x: unknown) => x),
    ])
    for (const x of errs) expect(x).toMatchObject({ code: 'AUTH_INVALID_CREDENTIALS' })
    expect(new Set(errs.map((x) => (x as Error).message)).size).toBe(1)
  })

  it('una cuenta desactivada no entra ni con la contraseña correcta; reactivarla permite volver', async () => {
    const { c, e } = await account()
    const [u] = await db.sql<{ id: string }[]>`select id from app_user where email = ${e}`
    await db.sql`update app_user set active = false where id = ${u?.id as string}`
    await expect(login(c.deps, e, PASSWORD)).rejects.toMatchObject({ code: 'AUTH_INVALID_CREDENTIALS' })
    await db.sql`update app_user set active = true where id = ${u?.id as string}`
    await expect(login(c.deps, e, PASSWORD)).resolves.toBeTruthy()
  })

  it('una contraseña vacía o gigante se rechaza sin trabajo y sin romper nada', async () => {
    const { c, e } = await account()
    const t0 = performance.now()
    for (const bad of ['', 'x'.repeat(100_000), undefined as unknown as string]) {
      await expect(login(c.deps, e, bad)).rejects.toMatchObject({ code: 'AUTH_INVALID_CREDENTIALS' })
    }
    expect(performance.now() - t0).toBeLessThan(2000)
  })

  it('cada ingreso crea un token distinto y no cierra los anteriores', async () => {
    const { c, e } = await account()
    const a = await login(c.deps, e, PASSWORD)
    const b = await login(c.deps, e, PASSWORD)
    expect(a.token).not.toBe(b.token)
    expect(await authenticate(c.deps, a.token)).not.toBeNull()
  })

  it('PRESUPUESTO POR EMAIL: 10 fallos en una hora y ni la contraseña correcta se evalúa; pasada la hora vuelve', async () => {
    const { c, e } = await account()
    for (let i = 0; i < 10; i++) {
      await expect(login(c.deps, e, `intento equivocado ${i}`)).rejects.toMatchObject({
        code: 'AUTH_INVALID_CREDENTIALS',
      })
    }
    await expect(login(c.deps, e, PASSWORD)).rejects.toMatchObject({ code: 'AUTH_LOGIN_LOCKED' })
    c.clock.advance(60 * 60_000 + 1000)
    await expect(login(c.deps, e, PASSWORD)).resolves.toBeTruthy()
  })

  it('con el presupuesto agotado el atacante no recibe señal: acierte o no, el error es idéntico', async () => {
    const { c, e } = await account()
    for (let i = 0; i < 10; i++) await login(c.deps, e, `mala ${i}`).catch(() => {})
    const right = await login(c.deps, e, PASSWORD).catch((x: unknown) => x)
    const wrong = await login(c.deps, e, 'otra distinta').catch((x: unknown) => x)
    expect((right as Error).message).toBe((wrong as Error).message)
    expect(right).toMatchObject({ code: 'AUTH_LOGIN_LOCKED' })
  })

  it('el presupuesto también protege a correos que NO existen (no se puede sondear sin límite)', async () => {
    const c = ctx()
    const ghost = email()
    for (let i = 0; i < 10; i++) await login(c.deps, ghost, `mala ${i}`).catch(() => {})
    await expect(login(c.deps, ghost, 'otra más')).rejects.toMatchObject({ code: 'AUTH_LOGIN_LOCKED' })
  })

  it('LÍMITE POR IP: 20 fallos contra distintos correos bloquean esa IP, otra IP no se afecta', async () => {
    const attacker = '203.0.113.7'
    const accounts = []
    for (let i = 0; i < 5; i++) accounts.push(await account())
    for (const { c, e } of accounts) {
      for (let i = 0; i < 4; i++) {
        await expect(login(c.deps, e, `mala ${i}`, { ip: attacker })).rejects.toMatchObject({
          code: 'AUTH_INVALID_CREDENTIALS',
        })
      }
    }
    const victim = await account()
    await expect(login(victim.c.deps, victim.e, PASSWORD, { ip: attacker })).rejects.toMatchObject({
      code: 'AUTH_LOGIN_LOCKED',
    })
    await expect(login(victim.c.deps, victim.e, PASSWORD, { ip: '198.51.100.9' })).resolves.toBeTruthy()
  })

  it('un ingreso exitoso NO borra los fallos previos (no se puede "limpiar" el contador entrando)', async () => {
    const { c, e } = await account()
    for (let i = 0; i < 9; i++) await login(c.deps, e, `mala ${i}`).catch(() => {})
    await expect(login(c.deps, e, PASSWORD)).resolves.toBeTruthy()
    await expect(login(c.deps, e, 'décima mala')).rejects.toMatchObject({ code: 'AUTH_INVALID_CREDENTIALS' })
    await expect(login(c.deps, e, PASSWORD)).rejects.toMatchObject({ code: 'AUTH_LOGIN_LOCKED' })
  })

  it('exige un secreto de al menos 32 caracteres', async () => {
    const c = ctx()
    await expect(login({ ...c.deps, secret: 'corto' }, email(), PASSWORD)).rejects.toThrow(/32 caracteres/)
  })
})

describe('crear y restablecer la contraseña', () => {
  it('no revela si un email existe: misma respuesta, y solo el existente recibe el código', async () => {
    const { c, e } = await account()
    const before = c.notifier.sent.length
    const ghost = email()
    expect(await requestPasswordReset(c.deps, e)).toEqual({ status: 'code_sent' })
    expect(await requestPasswordReset(c.deps, ghost)).toEqual({ status: 'code_sent' })
    expect(c.notifier.sent.length).toBe(before + 1)
    expect(c.notifier.sent.at(-1)).toMatchObject({ to: e, context: { purpose: 'reset' } })
  })

  it('con el código cambia la contraseña: la vieja deja de servir, la nueva sirve y abre sesión', async () => {
    const { c, e } = await account()
    await requestPasswordReset(c.deps, e)
    const s = await resetPassword(c.deps, e, await code(c, e), NEW_PASSWORD)
    expect(s.actor.role).toBe('customer')
    expect(await authenticate(c.deps, s.token)).toEqual(s.actor)
    await expect(login(c.deps, e, PASSWORD)).rejects.toMatchObject({ code: 'AUTH_INVALID_CREDENTIALS' })
    await expect(login(c.deps, e, NEW_PASSWORD)).resolves.toBeTruthy()
  })

  it('CIERRA todas las sesiones anteriores (quien tuviera la cuenta queda fuera)', async () => {
    const { c, e } = await account()
    const old = await login(c.deps, e, PASSWORD)
    await requestPasswordReset(c.deps, e)
    const fresh = await resetPassword(c.deps, e, await code(c, e), NEW_PASSWORD)
    expect(await authenticate(c.deps, old.token)).toBeNull()
    expect(await authenticate(c.deps, fresh.token)).not.toBeNull()
  })

  it('perdona el bloqueo por intentos fallidos: el dueño del correo recupera el acceso sin esperar la hora', async () => {
    const { c, e } = await account()
    for (let i = 0; i < 10; i++) await login(c.deps, e, `mala ${i}`).catch(() => {})
    await expect(login(c.deps, e, PASSWORD)).rejects.toMatchObject({ code: 'AUTH_LOGIN_LOCKED' })
    await requestPasswordReset(c.deps, e)
    await resetPassword(c.deps, e, await code(c, e), NEW_PASSWORD)
    await expect(login(c.deps, e, NEW_PASSWORD)).resolves.toBeTruthy()
  })

  it('una contraseña débil se rechaza SIN gastar el código (se puede reintentar con el mismo)', async () => {
    const { c, e } = await account()
    await requestPasswordReset(c.deps, e)
    const otp = await code(c, e)
    await expect(resetPassword(c.deps, e, otp, 'corta')).rejects.toMatchObject({ code: 'AUTH_WEAK_PASSWORD' })
    await expect(resetPassword(c.deps, e, otp, 'password123')).rejects.toMatchObject({
      code: 'AUTH_WEAK_PASSWORD',
    })
    await expect(resetPassword(c.deps, e, otp, NEW_PASSWORD)).resolves.toBeTruthy()
  })

  it('el equipo creado SIN contraseña no puede ingresar hasta definirla con el código del correo', async () => {
    const { c } = await account()
    const owner = { userId: crypto.randomUUID(), role: 'owner' as const }
    await db.sql`insert into app_user (id, email, full_name, role) values (${owner.userId}, ${email()}, 'Dueña', 'owner')`
    const e = email()
    await createStaffUser(c.deps, owner, { email: e, fullName: 'Coach Nueva', role: 'coach' })
    await expect(login(c.deps, e, PASSWORD)).rejects.toMatchObject({ code: 'AUTH_INVALID_CREDENTIALS' })

    const [before] = await db.sql`select email_verified_at, password_hash from app_user where email = ${e}`
    expect(before?.email_verified_at).toBeNull()
    expect(before?.password_hash).toBeNull()

    await requestPasswordReset(c.deps, e)
    const s = await resetPassword(c.deps, e, await code(c, e), PASSWORD)
    expect(s.actor.role).toBe('coach')
    const [after] = await db.sql`select email_verified_at from app_user where email = ${e}`
    expect(after?.email_verified_at).toEqual(c.clock.now())
    await expect(login(c.deps, e, PASSWORD)).resolves.toBeTruthy()
  })

  it('MISMO NÚMERO, OTRO PROPÓSITO: un código de registro no restablece contraseñas, ni uno de restablecer completa registros', async () => {
    const same = { generateCode: () => '24681357' }

    // (a) Registro pendiente; antes de verificarlo aparece una cuenta con ese correo (p. ej. creada por el equipo).
    const c = ctx()
    const e = email()
    await registerCustomer({ ...c.deps, ...same }, reg(e))
    await db.sql`insert into app_user (id, email, full_name, role) values (${crypto.randomUUID()}, ${e}, 'Coach', 'coach')`
    await expect(resetPassword(c.deps, e, '24681357', NEW_PASSWORD)).rejects.toMatchObject({
      code: 'AUTH_INVALID_CODE',
    })
    await expect(login(c.deps, e, NEW_PASSWORD)).rejects.toMatchObject({ code: 'AUTH_INVALID_CREDENTIALS' })

    // (b) Un código de restablecer (mismo número) tampoco completa un registro pendiente.
    const d = ctx()
    const f = email()
    await registerCustomer({ ...d.deps, ...same }, reg(f))
    d.clock.advance(1000)
    await requestPasswordReset({ ...d.deps, ...same }, f) // sin cuenta: no se envía, pero queda como el código vigente
    await expect(completeRegistration(d.deps, f, '24681357')).rejects.toMatchObject({
      code: 'AUTH_INVALID_CODE',
    })
    expect(await count('app_user', `email = '${f}'`)).toBe(0)
  })

  it('un código incorrecto falla con mensaje genérico y no cambia nada', async () => {
    const { c, e } = await account()
    await requestPasswordReset(c.deps, e)
    await expect(resetPassword(c.deps, e, wrongCode(await code(c, e)), NEW_PASSWORD)).rejects.toMatchObject({
      code: 'AUTH_INVALID_CODE',
    })
    await expect(login(c.deps, e, PASSWORD)).resolves.toBeTruthy() // sigue valiendo la original
  })

  it.each([
    ['vacío, corto, largo o con letras', ['', '123', 'X', 'abcdefgh', '1234567']],
    ['con un dígito de más o de menos que el real', ['REAL-1', 'REAL+0']],
    ['inyección y basura', ["'; drop table app_user;--", '1234 5678', '１２３４５６７８']],
  ])('un código mal formado (%s) se rechaza y cuenta como intento fallido', async (_n, bads) => {
    const { c, e } = await account()
    await requestPasswordReset(c.deps, e)
    const real = await code(c, e)
    for (const raw of bads) {
      const bad = raw === 'REAL-1' ? real.slice(1) : raw === 'REAL+0' ? `${real}0` : raw
      await expect(resetPassword(c.deps, e, bad, NEW_PASSWORD)).rejects.toMatchObject({
        code: 'AUTH_INVALID_CODE',
      })
    }
    const [row] =
      await db.sql`select attempts from otp_challenge where email = ${e} order by seq desc limit 1`
    expect(row?.attempts).toBe(bads.length) // cada intento cuenta aunque ni se compare
  })

  it('vence a los 10 minutos exactos; a 9:59 todavía sirve', async () => {
    const a = await account()
    await requestPasswordReset(a.c.deps, a.e)
    const otpA = await code(a.c, a.e)
    a.c.clock.advance(10 * 60_000 - 1000)
    await expect(resetPassword(a.c.deps, a.e, otpA, NEW_PASSWORD)).resolves.toBeTruthy()

    const b = await account()
    await requestPasswordReset(b.c.deps, b.e)
    const otpB = await code(b.c, b.e)
    b.c.clock.advance(10 * 60_000)
    await expect(resetPassword(b.c.deps, b.e, otpB, NEW_PASSWORD)).rejects.toMatchObject({
      code: 'AUTH_INVALID_CODE',
    })
  })

  it('es de un solo uso, y al pedir uno nuevo el anterior deja de servir', async () => {
    const { c, e } = await account()
    await requestPasswordReset(c.deps, e)
    const first = await code(c, e)
    c.clock.advance(1000)
    await requestPasswordReset(c.deps, e)
    const second = await code(c, e)
    if (first !== second) {
      await expect(resetPassword(c.deps, e, first, NEW_PASSWORD)).rejects.toMatchObject({
        code: 'AUTH_INVALID_CODE',
      })
    }
    await resetPassword(c.deps, e, second, NEW_PASSWORD)
    await expect(resetPassword(c.deps, e, second, 'una tercera clave larga')).rejects.toMatchObject({
      code: 'AUTH_INVALID_CODE',
    })
  })

  it('sin ningún código pedido, canjear falla igual (sin revelar nada)', async () => {
    const c = ctx()
    await expect(resetPassword(c.deps, email(), '12345678', NEW_PASSWORD)).rejects.toMatchObject({
      code: 'AUTH_INVALID_CODE',
    })
  })

  it('tras 5 intentos fallidos el código se bloquea, incluso con el correcto; uno nuevo lo desbloquea', async () => {
    const { c, e } = await account()
    await requestPasswordReset(c.deps, e)
    const otp = await code(c, e)
    for (let i = 0; i < 5; i++) {
      await expect(resetPassword(c.deps, e, wrongCode(otp), NEW_PASSWORD)).rejects.toMatchObject({
        code: 'AUTH_INVALID_CODE',
      })
    }
    await expect(resetPassword(c.deps, e, otp, NEW_PASSWORD)).rejects.toMatchObject({
      code: 'AUTH_CODE_LOCKED',
    })
    c.clock.advance(1000)
    await requestPasswordReset(c.deps, e)
    await expect(resetPassword(c.deps, e, await code(c, e), NEW_PASSWORD)).resolves.toBeTruthy()
  })

  it('límite de pedidos: 5 por ventana de 15 min por email, también para correos que no existen', async () => {
    const c = ctx()
    const ghost = email()
    for (let i = 0; i < 5; i++) await requestPasswordReset(c.deps, ghost)
    await expect(requestPasswordReset(c.deps, ghost)).rejects.toMatchObject({ code: 'AUTH_RATE_LIMITED' })
    c.clock.advance(15 * 60_000 + 1000)
    await expect(requestPasswordReset(c.deps, ghost)).resolves.toBeTruthy()
  })

  it('una cuenta desactivada no recibe el código ni puede restablecer', async () => {
    const { c, e } = await account()
    const [u] = await db.sql<{ id: string }[]>`select id from app_user where email = ${e}`
    await db.sql`update app_user set active = false where id = ${u?.id as string}`
    const before = c.notifier.sent.length
    await requestPasswordReset(c.deps, e)
    expect(c.notifier.sent.length).toBe(before) // no se envió nada
    await expect(resetPassword(c.deps, e, '12345678', NEW_PASSWORD)).rejects.toMatchObject({
      code: 'AUTH_INVALID_CODE',
    })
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
    expect(codes.size).toBeGreaterThan(115)
    const sorted = [...codes].map(Number).sort((a, b) => a - b)
    const gaps = sorted.slice(1).map((v, i) => v - (sorted[i] as number))
    expect(Math.min(...gaps)).toBeGreaterThan(1) // sin patrón consecutivo
  })

  it('los ceros a la izquierda se conservan', async () => {
    const c = ctx()
    const e = email()
    await registerCustomer({ ...c.deps, generateCode: () => '00000042' }, reg(e))
    await expect(completeRegistration(c.deps, e, '42')).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' })
    await expect(completeRegistration(c.deps, e, '00000042')).resolves.toBeTruthy()
  })

  it('PEDIR UN CÓDIGO NUEVO NO REINICIA LOS INTENTOS: 10 fallos por hora por email sumando todos sus códigos', async () => {
    const { c, e } = await account()
    for (let round = 0; round < 2; round++) {
      await requestPasswordReset(c.deps, e)
      const bad = wrongCode(await code(c, e))
      for (let i = 0; i < 5; i++) {
        await expect(resetPassword(c.deps, e, bad, NEW_PASSWORD)).rejects.toMatchObject({
          code: 'AUTH_INVALID_CODE',
        })
      }
      c.clock.advance(1000)
    }
    await requestPasswordReset(c.deps, e)
    const good = await code(c, e)
    await expect(resetPassword(c.deps, e, good, NEW_PASSWORD)).rejects.toMatchObject({
      code: 'AUTH_CODE_LOCKED',
    })
    const [ch] =
      await db.sql`select attempts, consumed_at from otp_challenge where email = ${e} order by seq desc limit 1`
    expect(ch?.attempts).toBe(0) // ni se evaluó
    expect(ch?.consumed_at).toBeNull()

    c.clock.advance(60 * 60_000)
    await requestPasswordReset(c.deps, e)
    await expect(resetPassword(c.deps, e, await code(c, e), NEW_PASSWORD)).resolves.toBeTruthy()
  })

  it('con el presupuesto agotado el error es idéntico acierte o no el código', async () => {
    const { c, e } = await account()
    for (let round = 0; round < 2; round++) {
      await requestPasswordReset(c.deps, e)
      const bad = wrongCode(await code(c, e))
      for (let i = 0; i < 5; i++) await resetPassword(c.deps, e, bad, NEW_PASSWORD).catch(() => {})
      c.clock.advance(1000)
    }
    await requestPasswordReset(c.deps, e)
    const good = await code(c, e)
    const a = await resetPassword(c.deps, e, good, NEW_PASSWORD).catch((x: unknown) => x)
    const b = await resetPassword(c.deps, e, wrongCode(good), NEW_PASSWORD).catch((x: unknown) => x)
    expect((a as Error).message).toBe((b as Error).message)
    expect(a).toMatchObject({ code: 'AUTH_CODE_LOCKED' })
  })

  it('LÍMITE POR IP de verificaciones: 20 fallos contra distintos correos bloquean esa IP', async () => {
    const attacker = '203.0.113.8'
    const accounts = []
    for (let i = 0; i < 5; i++) accounts.push(await account())
    for (const { c, e } of accounts) {
      await requestPasswordReset(c.deps, e)
      const bad = wrongCode(await code(c, e))
      for (let i = 0; i < 4; i++) {
        await expect(resetPassword(c.deps, e, bad, NEW_PASSWORD, { ip: attacker })).rejects.toMatchObject({
          code: 'AUTH_INVALID_CODE',
        })
      }
    }
    const victim = await account()
    await requestPasswordReset(victim.c.deps, victim.e)
    const goodCode = await code(victim.c, victim.e)
    await expect(
      resetPassword(victim.c.deps, victim.e, goodCode, NEW_PASSWORD, { ip: attacker }),
    ).rejects.toMatchObject({ code: 'AUTH_CODE_LOCKED' })
    await expect(
      resetPassword(victim.c.deps, victim.e, goodCode, NEW_PASSWORD, { ip: '198.51.100.9' }),
    ).resolves.toBeTruthy()
  })

  it('LÍMITE POR IP de pedidos: 20 códigos por ventana desde la misma IP, aunque sean correos distintos', async () => {
    const c = ctx()
    const ip = '203.0.113.50'
    for (let i = 0; i < 20; i++) await requestPasswordReset(c.deps, email(), { ip })
    await expect(requestPasswordReset(c.deps, email(), { ip })).rejects.toMatchObject({
      code: 'AUTH_RATE_LIMITED',
    })
    await expect(registerCustomer(c.deps, reg(email()), { ip })).rejects.toMatchObject({
      code: 'AUTH_RATE_LIMITED',
    })
    await expect(requestPasswordReset(c.deps, email(), { ip: '203.0.113.51' })).resolves.toBeTruthy()
    c.clock.advance(15 * 60_000 + 1000)
    await expect(requestPasswordReset(c.deps, email(), { ip })).resolves.toBeTruthy()
  })

  it('una IP inválida o gigante se ignora sin romper nada', async () => {
    const c = ctx()
    await expect(requestPasswordReset(c.deps, email(), { ip: 'x'.repeat(500) })).resolves.toBeTruthy()
    await expect(requestPasswordReset(c.deps, email(), { ip: '   ' })).resolves.toBeTruthy()
  })
})

describe('sesiones', () => {
  async function loggedIn() {
    const c = ctx()
    const e = email()
    const session = await registered(c, e)
    return { c, e, session }
  }

  it('vence a los 30 días exactos', async () => {
    const { c, session } = await loggedIn()
    c.clock.advance(30 * 86_400_000 - 1)
    expect(await authenticate(c.deps, session.token)).not.toBeNull()
    c.clock.advance(1)
    expect(await authenticate(c.deps, session.token)).toBeNull()
  })

  it('cerrar sesión la revoca', async () => {
    const { c, session } = await loggedIn()
    await logout(c.deps, session.token)
    expect(await authenticate(c.deps, session.token)).toBeNull()
  })

  it('tokens inventados, vacíos o gigantes no autentican (y no rompen nada)', async () => {
    const { c } = await loggedIn()
    for (const t of ['', 'x', 'a'.repeat(43), 'a'.repeat(5000), "' or 1=1 --"]) {
      expect(await authenticate(c.deps, t)).toBeNull()
    }
  })

  it('requireActor lanza AUTH_UNAUTHENTICATED sin sesión válida', async () => {
    const { c, session } = await loggedIn()
    await expect(requireActor(c.deps, undefined)).rejects.toMatchObject({ code: 'AUTH_UNAUTHENTICATED' })
    await expect(requireActor(c.deps, 'basura')).rejects.toMatchObject({ code: 'AUTH_UNAUTHENTICATED' })
    await expect(requireActor(c.deps, session.token)).resolves.toEqual(session.actor)
  })

  it('cada inicio de sesión crea un token distinto', async () => {
    const { c, e, session } = await loggedIn()
    const second = await login(c.deps, e, PASSWORD)
    expect(second.token).not.toBe(session.token)
    expect(await authenticate(c.deps, session.token)).not.toBeNull() // la primera sigue activa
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

  it('el owner crea admin, coach y recepción, y ellos definen su contraseña con el código del correo e ingresan', async () => {
    const { c, owner } = await team()
    for (const role of ['admin', 'coach', 'front_desk'] as const) {
      const e = email()
      await createStaffUser(c.deps, owner, { email: e, fullName: `Persona ${role}`, role })
      await requestPasswordReset(c.deps, e)
      await resetPassword(c.deps, e, await code(c, e), PASSWORD)
      const session = await login(c.deps, e, PASSWORD)
      expect(session.actor.role).toBe(role)
      expect(session.actor.customerId).toBeUndefined()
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
    await requestPasswordReset(c.deps, e)
    const session = await resetPassword(c.deps, e, await code(c, e), PASSWORD)
    expect(await authenticate(c.deps, session.token)).not.toBeNull()

    await setUserActiveStatus(c.deps, owner, session.actor.userId, false)
    expect(await authenticate(c.deps, session.token)).toBeNull()
    await expect(login(c.deps, e, PASSWORD)).rejects.toMatchObject({ code: 'AUTH_INVALID_CREDENTIALS' })
    await requestPasswordReset(c.deps, e)
    expect(c.notifier.sent.filter((m) => m.to === e)).toHaveLength(1) // no se envía código a cuentas inactivas

    await setUserActiveStatus(c.deps, owner, session.actor.userId, true)
    await expect(login(c.deps, e, PASSWORD)).resolves.toBeTruthy()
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
    const loginA = await registered(c, a)
    const loginB = await registered(c, b)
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
  it('registro → el correo llega por SMTP → el código del correo verifica la cuenta, y la contraseña NO viaja', async () => {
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
      const deps: AuthDeps = {
        sql: db.sql,
        clock: fixedClock(T0),
        notifier,
        secret: SECRET,
        passwordCost: FAST,
      }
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

      expect(`${mail?.text}${mail?.html}${mail?.subject}`).not.toContain(PASSWORD)

      const session = await completeRegistration(deps, e, otp as string)
      expect(session.actor.role).toBe('customer')
      await expect(login(deps, e, PASSWORD)).resolves.toBeTruthy()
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
      await requestPasswordReset(
        { sql: db.sql, clock: fixedClock(T0), notifier, secret: SECRET, passwordCost: FAST },
        email(),
      )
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
      async sendEmail() {
        throw new Error('SMTP caído')
      },
    }
    const deps: AuthDeps = {
      sql: db.sql,
      clock: fixedClock(T0),
      notifier: broken,
      secret: SECRET,
      passwordCost: FAST,
      onNotifyError: (x) => errors.push(x),
    }
    // Mismo resultado para un email con cuenta que para uno sin cuenta
    const good: AuthDeps = { ...deps, notifier: memoryNotifier() }
    await registerCustomer(good, reg(e))
    await completeRegistration(
      good,
      e,
      (good.notifier as ReturnType<typeof memoryNotifier>).lastCodeFor(e) as string,
    )
    await expect(requestPasswordReset(deps, e)).resolves.toEqual({ status: 'code_sent' })
    await expect(requestPasswordReset(deps, email())).resolves.toEqual({ status: 'code_sent' })
    expect(errors).toHaveLength(1) // solo falló el envío real (el email existente)
    expect((errors[0] as Error).message).toBe('SMTP caído')
  })
})
