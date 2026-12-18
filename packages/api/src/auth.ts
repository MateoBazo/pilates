import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import {
  bumpChallengeAttempts,
  consumeChallenge,
  countChallengesSince,
  countUsersWithRole,
  findSessionByTokenHash,
  findUserByEmail,
  findUserById,
  insertChallenge,
  insertCustomerWithConsent,
  insertSession,
  insertUser,
  lockEmail,
  lockLatestChallenge,
  revokeSessionByTokenHash,
  revokeUserSessions,
  type Sql,
  setUserActive,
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
  isRateLimited,
  isSessionActive,
  isValidEmail,
  normalizeEmail,
  type Role,
  rateWindowStart,
  requirePermission,
  sessionExpiry,
} from '@pilates/domain'
import type { Notifier } from '@pilates/notifications'

export interface AuthDeps {
  sql: Sql
  clock: Clock
  notifier: Notifier
  /** Secreto del servidor (≥ 32 caracteres) para firmar los códigos. Viene del entorno de cada instalación. */
  secret: string
  policy?: AuthPolicy
  newId?: () => string
  /**
   * Se llama si el envío del código falla. El usuario NO ve el error (hacerlo revelaría qué emails
   * existen cuando el correo está caído); el operador sí debe verlo: conéctalo al log de errores.
   */
  onNotifyError?: (error: unknown) => void
}

const policyOf = (d: AuthDeps) => d.policy ?? defaultAuthPolicy
const idOf = (d: Pick<AuthDeps, 'newId'>) => d.newId ?? (() => crypto.randomUUID())
const invalidInput = (msg: string) => new DomainError('AUTH_INVALID_INPUT', msg)
/** Mensaje deliberadamente genérico: no revela si el email existe ni por qué falló el código. */
const badCode = () => new DomainError('AUTH_INVALID_CODE', 'Código incorrecto o vencido')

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

// ───────────────────────────── pedir código ─────────────────────────────

export interface CodeRequestResult {
  status: 'code_sent'
}

/**
 * Pide un código de acceso. NO revela si el email existe: responde igual en ambos casos y el
 * límite de pedidos se aplica por email aunque no exista usuario.
 */
export async function requestLoginCode(deps: AuthDeps, rawEmail: string): Promise<CodeRequestResult> {
  assertSecret(deps.secret)
  const email = normalizeEmail(rawEmail)
  if (!isValidEmail(email)) throw invalidInput('Email inválido')
  const now = deps.clock.now()
  const policy = policyOf(deps)

  const toSend = await deps.sql.begin(async (tx) => {
    await lockEmail(tx, email)
    if (isRateLimited(await countChallengesSince(tx, email, rateWindowStart(now, policy)), policy)) {
      throw new DomainError('AUTH_RATE_LIMITED', 'Demasiados intentos. Espera unos minutos')
    }
    const id = idOf(deps)()
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
    await insertChallenge(tx, {
      id,
      email,
      codeHash: hashCode(deps.secret, id, code),
      expiresAt: challengeExpiry(now, policy),
      createdAt: now,
    })
    const user = await findUserByEmail(tx, email)
    return user?.active ? code : null
  })

  // Se envía fuera de la transacción: si el proveedor falla, el usuario simplemente vuelve a pedirlo.
  if (toSend !== null) {
    try {
      await deps.notifier.sendOtp(email, toSend)
    } catch (error) {
      deps.onNotifyError?.(error)
    }
  }
  return { status: 'code_sent' }
}

// ───────────────────────────── registro de clientes ─────────────────────────────

export interface RegisterCustomerInput {
  email: string
  fullName: string
  phone: string
  /** El cliente aceptó la política de privacidad y los términos. */
  consent: boolean
}

const phoneRe = /^\+?\d{7,15}$/

/**
 * Registra un cliente y le envía su primer código. Si el email ya tiene cuenta NO crea otra:
 * se limita a enviar un código de acceso (respuesta idéntica, sin filtrar qué emails existen).
 */
export async function registerCustomer(
  deps: AuthDeps,
  input: RegisterCustomerInput,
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
  const newId = idOf(deps)
  await deps.sql.begin(async (tx) => {
    await lockEmail(tx, email)
    if (await findUserByEmail(tx, email)) return
    const customerId = newId()
    await insertCustomerWithConsent(tx, { id: customerId, fullName, phone, email, consentAt: now })
    await insertUser(tx, { id: newId(), email, fullName, role: 'customer', customerId })
  })
  return requestLoginCode(deps, email)
}

// ───────────────────────────── verificar código → sesión ─────────────────────────────

export interface LoginResult {
  /** Token opaco para la cookie httpOnly. Se muestra UNA vez: en la base solo queda su hash. */
  token: string
  expiresAt: Date
  actor: Actor
}

type Verification = { kind: 'ok'; result: LoginResult } | { kind: 'bad' } | { kind: 'locked' }

export async function verifyLoginCode(deps: AuthDeps, rawEmail: string, code: string): Promise<LoginResult> {
  assertSecret(deps.secret)
  const email = normalizeEmail(rawEmail)
  const now = deps.clock.now()
  const policy = policyOf(deps)

  // Los intentos fallidos deben PERSISTIR: por eso la transacción no lanza, devuelve el veredicto.
  const outcome = await deps.sql.begin(async (tx): Promise<Verification> => {
    await lockEmail(tx, email)
    const challenge = await lockLatestChallenge(tx, email)
    if (!challenge) return { kind: 'bad' }

    const state = challengeState(challenge, now, policy)
    if (state === 'locked') return { kind: 'locked' }
    if (state !== 'usable') return { kind: 'bad' }

    const matches =
      /^\d{6}$/.test(code) && safeEqualHex(hashCode(deps.secret, challenge.id, code), challenge.codeHash)
    if (!matches) {
      await bumpChallengeAttempts(tx, challenge.id)
      return { kind: 'bad' }
    }

    await consumeChallenge(tx, challenge.id, now)
    const user = await findUserByEmail(tx, email)
    if (!user?.active) return { kind: 'bad' }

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
    throw new DomainError('AUTH_CODE_LOCKED', 'Demasiados intentos. Pide un código nuevo')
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
