import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import {
  bumpChallengeAttempts,
  consumeChallenge,
  countAttemptsByEmail,
  countAttemptsByIp,
  countChallengesSince,
  countUsersWithRole,
  findSessionByTokenHash,
  findUserByEmail,
  findUserById,
  insertChallenge,
  insertSession,
  insertUser,
  insertVerifiedCustomerUser,
  lockEmail,
  lockLatestChallenge,
  markEmailVerified,
  recordAttempt,
  revokeSessionByTokenHash,
  revokeUserSessions,
  type Sql,
  setUserActive,
  takePendingRegistration,
  upsertPendingRegistration,
} from '@pilates/db'
import {
  type Actor,
  type AuthPolicy,
  type Clock,
  canAssignRole,
  challengeExpiry,
  challengeState,
  DomainError,
  defaultAuthPolicy,
  failureWindowStart,
  isEmailFailureBudgetSpent,
  isIpFailureBudgetSpent,
  isIpRateLimited,
  isRateLimited,
  isSessionActive,
  isValidEmail,
  isWellFormedCode,
  normalizeEmail,
  type Role,
  rateWindowStart,
  requirePermission,
  sessionExpiry,
} from '@pilates/domain'
import type { Notifier, OtpContext } from '@pilates/notifications'

export interface AuthDeps {
  sql: Sql
  clock: Clock
  notifier: Notifier
  /** Secreto del servidor (≥ 32 caracteres) para firmar los códigos. Viene del entorno de cada instalación. */
  secret: string
  policy?: AuthPolicy
  newId?: () => string
  /** Generador de códigos. Por defecto: aleatorio criptográfico con ceros a la izquierda. Solo se cambia en tests. */
  generateCode?: () => string
  /**
   * Se llama si el envío del código falla. El usuario NO ve el error (hacerlo revelaría qué emails
   * existen cuando el correo está caído); el operador sí debe verlo: conéctalo al log de errores.
   */
  onNotifyError?: (error: unknown) => void
}

/** Datos del cliente HTTP que la capa web pasa para los límites por IP. Opcional (CLI, tests). */
export interface ClientInfo {
  ip?: string | undefined
}

const policyOf = (d: AuthDeps) => d.policy ?? defaultAuthPolicy
const idOf = (d: Pick<AuthDeps, 'newId'>) => d.newId ?? (() => crypto.randomUUID())
const invalidInput = (msg: string) => new DomainError('AUTH_INVALID_INPUT', msg)
/** Mensaje deliberadamente genérico: no revela si el email existe ni por qué falló el código. */
const badCode = () => new DomainError('AUTH_INVALID_CODE', 'Código incorrecto o vencido')
const rateLimited = () => new DomainError('AUTH_RATE_LIMITED', 'Demasiados intentos. Espera unos minutos')

function assertSecret(secret: string): void {
  if (secret.length < 32) throw new Error('AUTH_SECRET debe tener al menos 32 caracteres')
}

/** HMAC del código atado a SU desafío: un código de un desafío no sirve en otro. */
function hashCode(secret: string, challengeId: string, code: string): string {
  return createHmac('sha256', secret).update(`${challengeId}:${code}`).digest('hex')
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex')
  const y = Buffer.from(b, 'hex')
  return x.length === y.length && timingSafeEqual(x, y)
}

function normalizeIp(ip: string | undefined): string | null {
  const v = ip?.trim()
  return v && v.length <= 45 ? v : null
}

function defaultCode(policy: AuthPolicy): string {
  return String(randomInt(0, 10 ** policy.otpDigits)).padStart(policy.otpDigits, '0')
}

type Tx = Parameters<Parameters<Sql['begin']>[1]>[0]

/**
 * Emite un código nuevo (con sus límites) dentro de una transacción ya con el email bloqueado.
 * Devuelve el código en claro SOLO para enviarlo; en la base queda su HMAC.
 */
async function issueChallenge(
  tx: Tx,
  deps: AuthDeps,
  email: string,
  purpose: 'login' | 'register',
  ip: string | null,
): Promise<{ code: string; expiresAt: Date }> {
  const now = deps.clock.now()
  const policy = policyOf(deps)
  if (
    ip &&
    isIpRateLimited(await countAttemptsByIp(tx, 'request', ip, rateWindowStart(now, policy)), policy)
  ) {
    throw rateLimited()
  }
  if (isRateLimited(await countChallengesSince(tx, email, rateWindowStart(now, policy)), policy)) {
    throw rateLimited()
  }
  await recordAttempt(tx, { kind: 'request', email, ip, at: now })

  const id = idOf(deps)()
  const code = (deps.generateCode ?? (() => defaultCode(policy)))()
  const expiresAt = challengeExpiry(now, policy)
  await insertChallenge(tx, {
    id,
    email,
    codeHash: hashCode(deps.secret, id, code),
    expiresAt,
    createdAt: now,
    purpose,
  })
  return { code, expiresAt }
}

/** Envía fuera de la transacción: si el proveedor falla, el usuario vuelve a pedirlo y el operador lo ve. */
async function deliver(deps: AuthDeps, to: string, code: string, context: OtpContext): Promise<void> {
  try {
    await deps.notifier.sendOtp(to, code, context)
  } catch (error) {
    deps.onNotifyError?.(error)
  }
}

// ───────────────────────────── pedir código de ingreso ─────────────────────────────

export interface CodeRequestResult {
  status: 'code_sent'
}

/**
 * Pide un código de ingreso para una cuenta existente. NO revela si el email existe: responde igual
 * en ambos casos y los límites se aplican por email e IP aunque no exista usuario.
 */
export async function requestLoginCode(
  deps: AuthDeps,
  rawEmail: string,
  client: ClientInfo = {},
): Promise<CodeRequestResult> {
  assertSecret(deps.secret)
  const email = normalizeEmail(rawEmail)
  if (!isValidEmail(email)) throw invalidInput('Email inválido')

  const toSend = await deps.sql.begin(async (tx) => {
    await lockEmail(tx, email)
    const { code } = await issueChallenge(tx, deps, email, 'login', normalizeIp(client.ip))
    const user = await findUserByEmail(tx, email)
    return user?.active ? code : null
  })
  if (toSend !== null) await deliver(deps, email, toSend, { purpose: 'login' })
  return { status: 'code_sent' }
}

// ───────────────────────────── registro con verificación de correo ─────────────────────────────

export interface RegisterCustomerInput {
  email: string
  fullName: string
  phone: string
  /** El cliente aceptó la política de privacidad y los términos. */
  consent: boolean
}

const phoneRe = /^\+?\d{7,15}$/

/**
 * Inicia el registro. **No crea ninguna cuenta**: guarda los datos como registro pendiente y envía un
 * código al correo. La cuenta nace solo cuando quien tiene ese correo ingresa el código
 * (`verifyLoginCode`), así nadie puede registrar el email de otra persona con datos falsos.
 *
 * Si el email ya tiene cuenta, no se crea nada y se envía un código de ingreso (respuesta idéntica,
 * sin filtrar qué emails existen). Un nuevo intento sobre el mismo email reemplaza al anterior.
 */
export async function registerCustomer(
  deps: AuthDeps,
  input: RegisterCustomerInput,
  client: ClientInfo = {},
): Promise<CodeRequestResult> {
  assertSecret(deps.secret)
  const email = normalizeEmail(input.email)
  const fullName = input.fullName.trim()
  const phone = input.phone.replace(/[\s-]/g, '')
  if (!isValidEmail(email)) throw invalidInput('Email inválido')
  if (fullName.length === 0) throw invalidInput('El nombre es obligatorio')
  if (!phoneRe.test(phone)) throw invalidInput('Teléfono inválido (solo dígitos, con o sin +)')
  if (input.consent !== true) {
    throw new DomainError('AUTH_CONSENT_REQUIRED', 'Debes aceptar la política de privacidad para registrarte')
  }

  const now = deps.clock.now()
  const ip = normalizeIp(client.ip)
  const toSend = await deps.sql.begin(async (tx): Promise<{ code: string; context: OtpContext } | null> => {
    await lockEmail(tx, email)
    const existing = await findUserByEmail(tx, email)
    if (existing) {
      const { code } = await issueChallenge(tx, deps, email, 'login', ip)
      return existing.active ? { code, context: { purpose: 'login' } } : null
    }
    const { code, expiresAt } = await issueChallenge(tx, deps, email, 'register', ip)
    await upsertPendingRegistration(tx, { email, fullName, phone, consentAt: now, expiresAt, createdAt: now })
    return { code, context: { purpose: 'register', fullName } }
  })
  if (toSend) await deliver(deps, email, toSend.code, toSend.context)
  return { status: 'code_sent' }
}

// ───────────────────────────── verificar código → sesión ─────────────────────────────

export interface LoginResult {
  /** Token opaco para la cookie httpOnly. Se muestra UNA vez: en la base solo queda su hash. */
  token: string
  expiresAt: Date
  actor: Actor
}

type Verification = { kind: 'ok'; result: LoginResult } | { kind: 'bad' } | { kind: 'locked' }

/**
 * Canjea un código. Sirve para ingresar y para completar un registro (si el código era de registro,
 * aquí recién se crea la cuenta, ya con el correo verificado, y se abre la sesión).
 *
 * Defensas contra obtener el código por fuerza bruta:
 * 1. 8 dígitos, vigencia 10 min, un solo uso, 5 intentos por código.
 * 2. Presupuesto ACUMULADO de fallos por email (10/hora): pedir códigos nuevos no reinicia los intentos.
 * 3. Presupuesto de fallos por IP (20/hora): frena a quien prueba contra muchos emails.
 * 4. Con el presupuesto agotado ni siquiera se evalúa el código (el atacante no obtiene señal alguna).
 */
export async function verifyLoginCode(
  deps: AuthDeps,
  rawEmail: string,
  code: string,
  client: ClientInfo = {},
): Promise<LoginResult> {
  assertSecret(deps.secret)
  const email = normalizeEmail(rawEmail)
  const now = deps.clock.now()
  const policy = policyOf(deps)
  const ip = normalizeIp(client.ip)

  // Los fallos deben PERSISTIR: por eso la transacción no lanza, devuelve el veredicto.
  const outcome = await deps.sql.begin(async (tx): Promise<Verification> => {
    await lockEmail(tx, email)
    const since = failureWindowStart(now)

    if (isEmailFailureBudgetSpent(await countAttemptsByEmail(tx, 'verify_fail', email, since), policy)) {
      return { kind: 'locked' }
    }
    if (ip && isIpFailureBudgetSpent(await countAttemptsByIp(tx, 'verify_fail', ip, since), policy)) {
      return { kind: 'locked' }
    }

    const fail = async (): Promise<Verification> => {
      await recordAttempt(tx, { kind: 'verify_fail', email, ip, at: now })
      return { kind: 'bad' }
    }

    const challenge = await lockLatestChallenge(tx, email)
    if (!challenge) return fail()

    const state = challengeState(challenge, now, policy)
    if (state === 'locked') return { kind: 'locked' }
    if (state !== 'usable') return fail()

    const matches =
      isWellFormedCode(code, policy) &&
      safeEqualHex(hashCode(deps.secret, challenge.id, code), challenge.codeHash)
    if (!matches) {
      await bumpChallengeAttempts(tx, challenge.id)
      return fail()
    }

    await consumeChallenge(tx, challenge.id, now)

    let user = await findUserByEmail(tx, email)
    if (challenge.purpose === 'register' && !user) {
      // El correo quedó probado: recién ahora nace la cuenta, con los datos del registro pendiente.
      const pending = await takePendingRegistration(tx, email)
      if (!pending || now.getTime() >= pending.expiresAt.getTime()) return fail()
      const newId = idOf(deps)
      const customerId = newId()
      const userId = newId()
      await insertVerifiedCustomerUser(tx, {
        customerId,
        userId,
        email,
        fullName: pending.fullName,
        phone: pending.phone,
        consentAt: pending.consentAt,
        verifiedAt: now,
      })
      user = { id: userId, email, fullName: pending.fullName, role: 'customer', customerId, active: true }
    }
    if (!user?.active) return fail()
    await markEmailVerified(tx, user.id, now)

    const token = randomBytes(32).toString('base64url')
    const expiresAt = sessionExpiry(now, policy)
    await insertSession(tx, {
      id: idOf(deps)(),
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt,
      createdAt: now,
    })
    return {
      kind: 'ok',
      result: {
        token,
        expiresAt,
        actor: { userId: user.id, role: user.role, customerId: user.customerId ?? undefined },
      },
    }
  })

  if (outcome.kind === 'ok') return outcome.result
  if (outcome.kind === 'locked') {
    throw new DomainError('AUTH_CODE_LOCKED', 'Demasiados intentos. Espera un rato o pide un código nuevo')
  }
  throw badCode()
}

// ───────────────────────────── sesión ─────────────────────────────

/** Resuelve un token de sesión a quién actúa. Devuelve null si no es válido (no lanza). */
export async function authenticate(
  deps: Pick<AuthDeps, 'sql' | 'clock'>,
  token: string,
): Promise<Actor | null> {
  if (token.length === 0 || token.length > 200) return null
  const found = await deps.sql.begin((tx) => findSessionByTokenHash(tx, hashToken(token)))
  if (!found?.user.active || !isSessionActive(found, deps.clock.now())) return null
  return { userId: found.user.id, role: found.user.role, customerId: found.user.customerId ?? undefined }
}

/** Exige sesión válida; para los puntos de entrada que no admiten anónimos. */
export async function requireActor(
  deps: Pick<AuthDeps, 'sql' | 'clock'>,
  token: string | undefined,
): Promise<Actor> {
  const actor = token ? await authenticate(deps, token) : null
  if (!actor) throw new DomainError('AUTH_UNAUTHENTICATED', 'Inicia sesión para continuar')
  return actor
}

export async function logout(deps: Pick<AuthDeps, 'sql' | 'clock'>, token: string): Promise<void> {
  await deps.sql.begin((tx) => revokeSessionByTokenHash(tx, hashToken(token), deps.clock.now()))
}

// ───────────────────────────── equipo del estudio ─────────────────────────────

export interface CreateStaffInput {
  email: string
  fullName: string
  role: Exclude<Role, 'customer'>
}

/** Crea una cuenta del equipo. Un owner crea cualquier rol; un admin solo coach y recepción. */
export async function createStaffUser(
  deps: Pick<AuthDeps, 'sql' | 'newId'>,
  actor: Actor,
  input: CreateStaffInput,
): Promise<{ userId: string }> {
  requirePermission(actor, 'staff:manage')
  if (!canAssignRole(actor.role, input.role)) {
    throw new DomainError('FORBIDDEN', `Un ${actor.role} no puede crear cuentas de tipo ${input.role}`)
  }
  return insertStaff(deps, input)
}

/** Crea al primer owner de una instalación. Solo se permite si todavía no hay ninguno. */
export async function bootstrapOwner(
  deps: Pick<AuthDeps, 'sql' | 'newId'>,
  input: { email: string; fullName: string },
): Promise<{ userId: string }> {
  return deps.sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended('auth:bootstrap-owner', 0))`
    if ((await countUsersWithRole(tx, 'owner')) > 0) {
      throw new DomainError('FORBIDDEN', 'Esta instalación ya tiene un owner')
    }
    return insertStaff(deps, { ...input, role: 'owner' }, tx)
  })
}

async function insertStaff(
  deps: Pick<AuthDeps, 'sql' | 'newId'>,
  input: CreateStaffInput,
  tx?: Parameters<Parameters<Sql['begin']>[1]>[0],
): Promise<{ userId: string }> {
  const email = normalizeEmail(input.email)
  const fullName = input.fullName.trim()
  if (!isValidEmail(email)) throw invalidInput('Email inválido')
  if (fullName.length === 0) throw invalidInput('El nombre es obligatorio')
  const userId = idOf(deps)()
  const run = async (t: NonNullable<typeof tx>) => {
    await lockEmail(t, email)
    if (await findUserByEmail(t, email)) throw invalidInput('Ya existe una cuenta con ese email')
    await insertUser(t, { id: userId, email, fullName, role: input.role, customerId: null })
  }
  if (tx) await run(tx)
  else await deps.sql.begin(run)
  return { userId }
}

/** Activa o desactiva una cuenta. Al desactivar se cierran todas sus sesiones. */
export async function setUserActiveStatus(
  deps: Pick<AuthDeps, 'sql' | 'clock'>,
  actor: Actor,
  userId: string,
  active: boolean,
): Promise<void> {
  requirePermission(actor, 'staff:manage')
  if (actor.userId === userId)
    throw new DomainError('FORBIDDEN', 'No puedes cambiar el estado de tu propia cuenta')
  await deps.sql.begin(async (tx) => {
    const target = await findUserById(tx, userId)
    if (!target) throw new DomainError('USER_NOT_FOUND', 'Usuario no encontrado')
    if (!canAssignRole(actor.role, target.role)) {
      throw new DomainError('FORBIDDEN', `Un ${actor.role} no puede gestionar cuentas de tipo ${target.role}`)
    }
    await setUserActive(tx, userId, active)
    if (!active) await revokeUserSessions(tx, userId, deps.clock.now())
  })
}
