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
    expect(await registerCustomer(c.deps, { ...reg(e), fullName: 'Otra Persona' })).toEqual({
      status: 'code_sent',
    })
    expect(await count('app_user', `email = '${e}'`)).toBe(1)
    expect(await count('customer', `email = '${e}'`)).toBe(1)
    expect(c.notifier.sent).toHaveLength(2)
  })
})

describe('códigos de acceso', () => {
  async function registered() {
    const c = ctx()
    const e = email()
    await registerCustomer(c.deps, reg(e))
    return { c, e, otp: await code(c, e) }
  }

  it('no revela si un email existe: misma respuesta y sin envío para un email desconocido', async () => {
    const c = ctx()
    expect(await requestLoginCode(c.deps, email())).toEqual({ status: 'code_sent' })
    expect(c.notifier.sent).toHaveLength(0)
  })

  it('un código incorrecto falla con mensaje genérico y no abre sesión', async () => {
    const { c, e, otp } = await registered()
    const wrong = otp === '000000' ? '111111' : '000000'
    await expect(verifyLoginCode(c.deps, e, wrong)).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' })
    expect(await count('session')).toBe(await count('session')) // sin sesiones nuevas para este usuario
    const [u] = await db.sql`select id from app_user where email = ${e}`
    expect(await count('session', `user_id = '${u?.id}'`)).toBe(0)
  })

  it('un código mal formado (no son 6 dígitos) se rechaza', async () => {
    const { c, e } = await registered()
    for (const bad of ['', 'abcdef', '12345', '1234567', '12 456']) {
      await expect(verifyLoginCode(c.deps, e, bad)).rejects.toMatchObject({ code: 'AUTH_INVALID_CODE' })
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
    const wrong = otp === '000000' ? '111111' : '000000'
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
      const otp = /\b(\d{6})\b/.exec(mail?.text ?? '')?.[1]
      expect(otp).toBeDefined()
      expect(mail?.subject).toContain(otp as string)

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
    await registerCustomer({ ...deps, notifier: memoryNotifier() }, reg(e))
    await expect(requestLoginCode(deps, e)).resolves.toEqual({ status: 'code_sent' })
    await expect(requestLoginCode(deps, email())).resolves.toEqual({ status: 'code_sent' })
    expect(errors).toHaveLength(1) // solo falló el envío real (el email existente)
    expect((errors[0] as Error).message).toBe('SMTP caído')
  })
})
