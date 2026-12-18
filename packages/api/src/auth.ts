import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import {
  bumpChallengeAttempts,
  clearAttempts,
  consumeChallenge,
  countAttemptsByEmail,
  countAttemptsByIp,
  countChallengesSince,
  countUsersWithRole,
  findCredentialsByEmail,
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
  setPasswordHash,
  setUserActive,
  takePendingRegistration,
  upsertPendingRegistration,
} from '@pilates/db'
import {
  type Actor,
  type AuthPolicy,
  assertStrongPassword,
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
import { burnPasswordCheck, hashPassword, type PasswordCost, verifyPassword } from './password'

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
  /** Costo del hash de contraseñas. Por defecto el recomendado; solo los tests lo bajan para ir rápido. */
  passwordCost?: PasswordCost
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
  purpose: 'register' | 'reset',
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

// ───────────────────────────── piezas comunes ─────────────────────────────

const badCredentials = () => new DomainError('AUTH_INVALID_CREDENTIALS', 'Correo o contraseña incorrectos')
const loginLocked = () =>
  new DomainError(
    'AUTH_LOGIN_LOCKED',
    'Demasiados intentos fallidos. Espera un rato o restablece tu contraseña',
  )

/** Longitud máxima que se procesa: evita que una contraseña gigante nos haga trabajar de más. */
const MAX_PASSWORD_INPUT = 1024

export interface LoginResult {
  /** Token opaco para la cookie httpOnly. Se muestra UNA vez: en la base solo queda su hash. */
  token: string
  expiresAt: Date
  actor: Actor
}

type Redeem = { kind: 'ok' } | { kind: 'bad' } | { kind: 'locked' }

/**
 * Canjea el código más reciente del email para un PROPÓSITO concreto. Debe llamarse dentro de una
 * transacción con el email ya bloqueado. No lanza: devuelve el veredicto para que los fallos PERSISTAN.
 *
 * Defensas contra obtener el código por fuerza bruta:
 * 1. 8 dígitos, vigencia 10 min, un solo uso, 5 intentos por código.
 * 2. Presupuesto ACUMULADO de fallos por email (10/hora): pedir códigos nuevos no reinicia los intentos.
 * 3. Presupuesto de fallos por IP (20/hora): frena a quien prueba contra muchos emails.
 * 4. Con el presupuesto agotado ni siquiera se evalúa el código (el atacante no obtiene señal alguna).
 * 5. Un código de un propósito no sirve para otro (verificar correo ≠ restablecer contraseña).
 */
async function redeemCode(
  tx: Tx,
  deps: AuthDeps,
  email: string,
  code: string,
  purpose: 'register' | 'reset',
  ip: string | null,
  now: Date,
): Promise<Redeem> {
  const policy = policyOf(deps)
  const since = failureWindowStart(now)
  if (isEmailFailureBudgetSpent(await countAttemptsByEmail(tx, 'verify_fail', email, since), policy)) {
    return { kind: 'locked' }
  }
  if (ip && isIpFailureBudgetSpent(await countAttemptsByIp(tx, 'verify_fail', ip, since), policy)) {
    return { kind: 'locked' }
  }
  const fail = async (): Promise<Redeem> => {
    await recordAttempt(tx, { kind: 'verify_fail', email, ip, at: now })
    return { kind: 'bad' }
  }

  const challenge = await lockLatestChallenge(tx, email)
  if (!challenge) return fail()
  const state = challengeState(challenge, now, policy)
  if (state === 'locked') return { kind: 'locked' }
  if (state !== 'usable' || challenge.purpose !== purpose) return fail()

  const matches =
    isWellFormedCode(code, policy) &&
    safeEqualHex(hashCode(deps.secret, challenge.id, code), challenge.codeHash)
  if (!matches) {
    await bumpChallengeAttempts(tx, challenge.id)
    return fail()
  }
  await consumeChallenge(tx, challenge.id, now)
  return { kind: 'ok' }
}

async function openSession(
  tx: Tx,
  deps: Pick<AuthDeps, 'newId' | 'policy'>,
  user: { id: string; role: Role; customerId: string | null },
  now: Date,
): Promise<LoginResult> {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = sessionExpiry(now, policyOf(deps as AuthDeps))
  await insertSession(tx, {
    id: idOf(deps)(),
    userId: user.id,
    tokenHash: hashToken(token),
    expiresAt,
    createdAt: now,
  })
  return {
    token,
    expiresAt,
    actor: { userId: user.id, role: user.role, customerId: user.customerId ?? undefined },
  }
}

const hashNew = (deps: AuthDeps, password: string) => hashPassword(password, deps.passwordCost)

const throwFor = (r: Exclude<Redeem, { kind: 'ok' }>): never => {
  if (r.kind === 'locked') {
    throw new DomainError('AUTH_CODE_LOCKED', 'Demasiados intentos. Espera un rato o pide un código nuevo')
  }
  throw badCode()
}

// ───────────────────────────── registro (verifica el correo) ─────────────────────────────

export interface CodeRequestResult {
  status: 'code_sent'
}

export interface RegisterCustomerInput {
  email: string
  fullName: string
  phone: string
  password: string
  /** El cliente aceptó la política de privacidad y los términos. */
  consent: boolean
}

const phoneRe = /^\+?\d{7,15}$/

/**
 * Inicia el registro. **No crea ninguna cuenta**: guarda los datos (con la contraseña ya hasheada) como
 * registro pendiente y envía un código al correo. La cuenta nace solo cuando quien tiene ese correo
 * ingresa el código (`completeRegistration`), así nadie puede registrar el email de otra persona.
 *
 * Si el email ya tiene cuenta no se crea nada: se envía un código de restablecer contraseña (la respuesta
 * es idéntica, sin filtrar qué emails existen). Un nuevo intento sobre el mismo email reemplaza al anterior.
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
  assertStrongPassword(input.password, { email, fullName })
  // Se hashea SIEMPRE (exista o no la cuenta) para que la respuesta no tarde distinto.
  const passwordHash = await hashNew(deps, input.password)

  const now = deps.clock.now()
  const ip = normalizeIp(client.ip)
  const toSend = await deps.sql.begin(async (tx): Promise<{ code: string; context: OtpContext } | null> => {
    await lockEmail(tx, email)
    const existing = await findUserByEmail(tx, email)
    if (existing) {
      const { code } = await issueChallenge(tx, deps, email, 'reset', ip)
      return existing.active ? { code, context: { purpose: 'reset' } } : null
    }
    const { code, expiresAt } = await issueChallenge(tx, deps, email, 'register', ip)
    await upsertPendingRegistration(tx, {
      email,
      fullName,
      phone,
      passwordHash,
      consentAt: now,
      expiresAt,
      createdAt: now,
    })
    return { code, context: { purpose: 'register', fullName } }
  })
  if (toSend) await deliver(deps, email, toSend.code, toSend.context)
  return { status: 'code_sent' }
}

/**
 * Canjea el código de verificación del registro. Recién aquí nace la cuenta (con el correo verificado, el
 * consentimiento y la contraseña elegida) y se abre la sesión.
 */
export async function completeRegistration(
  deps: AuthDeps,
  rawEmail: string,
  code: string,
  client: ClientInfo = {},
): Promise<LoginResult> {
  assertSecret(deps.secret)
  const email = normalizeEmail(rawEmail)
  const now = deps.clock.now()
  const ip = normalizeIp(client.ip)

  const outcome = await deps.sql.begin(async (tx): Promise<{ kind: 'ok'; result: LoginResult } | Redeem> => {
    await lockEmail(tx, email)
    const redeemed = await redeemCode(tx, deps, email, code, 'register', ip, now)
    if (redeemed.kind !== 'ok') return redeemed

    const pending = await takePendingRegistration(tx, email)
    if (!pending || now.getTime() >= pending.expiresAt.getTime() || (await findUserByEmail(tx, email))) {
      await recordAttempt(tx, { kind: 'verify_fail', email, ip, at: now })
      return { kind: 'bad' }
    }
    const newId = idOf(deps)
    const customerId = newId()
    const userId = newId()
    await insertVerifiedCustomerUser(tx, {
      customerId,
      userId,
      email,
      fullName: pending.fullName,
      phone: pending.phone,
      passwordHash: pending.passwordHash,
      consentAt: pending.consentAt,
      verifiedAt: now,
    })
    return {
      kind: 'ok',
      result: await openSession(tx, deps, { id: userId, role: 'customer', customerId }, now),
    }
  })
  if (outcome.kind === 'ok') return (outcome as { kind: 'ok'; result: LoginResult }).result
  return throwFor(outcome as Exclude<Redeem, { kind: 'ok' }>)
}

// ───────────────────────────── ingreso con contraseña ─────────────────────────────

/**
 * Ingresa con correo y contraseña. Defensas:
 * - Mismo error y mismo tiempo si el correo no existe, no tiene contraseña, está inactivo o la clave falla.
 * - Presupuesto de fallos por email (10/hora) y por IP (20/hora): con el presupuesto agotado ni la
 *   contraseña correcta se evalúa, así el límite no sirve de oráculo.
 * - El email queda bloqueado durante la verificación: diez intentos en paralelo no pasan el presupuesto.
 * - La contraseña nunca se registra ni se devuelve en errores.
 */
export async function login(
  deps: AuthDeps,
  rawEmail: string,
  password: string,
  client: ClientInfo = {},
): Promise<LoginResult> {
  assertSecret(deps.secret)
  const email = normalizeEmail(rawEmail)
  const now = deps.clock.now()
  const policy = policyOf(deps)
  const ip = normalizeIp(client.ip)
  const usable = typeof password === 'string' && password.length > 0 && password.length <= MAX_PASSWORD_INPUT

  const outcome = await deps.sql.begin(
    async (tx): Promise<{ kind: 'ok'; result: LoginResult } | { kind: 'bad' } | { kind: 'locked' }> => {
      await lockEmail(tx, email)
      const since = failureWindowStart(now)
      if (isEmailFailureBudgetSpent(await countAttemptsByEmail(tx, 'login_fail', email, since), policy)) {
        return { kind: 'locked' }
      }
      if (ip && isIpFailureBudgetSpent(await countAttemptsByIp(tx, 'login_fail', ip, since), policy)) {
        return { kind: 'locked' }
      }

      const creds = isValidEmail(email) ? await findCredentialsByEmail(tx, email) : null
      let good = false
      if (usable && creds?.passwordHash) good = await verifyPassword(password, creds.passwordHash)
      else await burnPasswordCheck(usable ? password : '', deps.passwordCost)

      if (!good || !creds?.user.active) {
        await recordAttempt(tx, { kind: 'login_fail', email, ip, at: now })
        return { kind: 'bad' }
      }
      return { kind: 'ok', result: await openSession(tx, deps, creds.user, now) }
    },
  )

  if (outcome.kind === 'ok') return (outcome as { kind: 'ok'; result: LoginResult }).result
  if (outcome.kind === 'locked') throw loginLocked()
  throw badCredentials()
}

// ───────────────────────────── crear / restablecer contraseña ─────────────────────────────

/**
 * Pide un código para crear o restablecer la contraseña (también es como el equipo, creado sin contraseña,
 * la define por primera vez). NO revela si el email existe: responde igual y aplica los límites siempre.
 */
export async function requestPasswordReset(
  deps: AuthDeps,
  rawEmail: string,
  client: ClientInfo = {},
): Promise<CodeRequestResult> {
  assertSecret(deps.secret)
  const email = normalizeEmail(rawEmail)
  if (!isValidEmail(email)) throw invalidInput('Email inválido')

  const toSend = await deps.sql.begin(async (tx) => {
    await lockEmail(tx, email)
    const { code } = await issueChallenge(tx, deps, email, 'reset', normalizeIp(client.ip))
    const user = await findUserByEmail(tx, email)
    return user?.active ? code : null
  })
  if (toSend !== null) await deliver(deps, email, toSend, { purpose: 'reset' })
  return { status: 'code_sent' }
}

/**
 * Cambia la contraseña con el código del correo. Al lograrlo: el correo queda verificado, se CIERRAN todas
 * las sesiones anteriores (si alguien tenía la cuenta, lo expulsa), se perdona el bloqueo por intentos
 * fallidos (quien controla el correo es el dueño) y se abre una sesión nueva.
 */
export async function resetPassword(
  deps: AuthDeps,
  rawEmail: string,
  code: string,
  newPassword: string,
  client: ClientInfo = {},
): Promise<LoginResult> {
  assertSecret(deps.secret)
  const email = normalizeEmail(rawEmail)
  // La contraseña se valida ANTES de gastar el código: una contraseña floja no debe quemar el único intento.
  assertStrongPassword(newPassword, { email })
  const passwordHash = await hashNew(deps, newPassword)
  const now = deps.clock.now()
  const ip = normalizeIp(client.ip)

  const outcome = await deps.sql.begin(async (tx): Promise<{ kind: 'ok'; result: LoginResult } | Redeem> => {
    await lockEmail(tx, email)
    const redeemed = await redeemCode(tx, deps, email, code, 'reset', ip, now)
    if (redeemed.kind !== 'ok') return redeemed

    const user = await findUserByEmail(tx, email)
    if (!user?.active) {
      await recordAttempt(tx, { kind: 'verify_fail', email, ip, at: now })
      return { kind: 'bad' }
    }
    await setPasswordHash(tx, user.id, passwordHash)
    await markEmailVerified(tx, user.id, now)
    await revokeUserSessions(tx, user.id, now)
    await clearAttempts(tx, 'login_fail', email)
    return { kind: 'ok', result: await openSession(tx, deps, user, now) }
  })
  if (outcome.kind === 'ok') return (outcome as { kind: 'ok'; result: LoginResult }).result
  return throwFor(outcome as Exclude<Redeem, { kind: 'ok' }>)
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
