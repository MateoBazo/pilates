import type { Role } from '@pilates/domain'
import type { Db } from './repo'

export type ChallengePurpose = 'register' | 'reset'

export interface UserRow {
  id: string
  email: string
  fullName: string
  role: Role
  customerId: string | null
  active: boolean
}

type RawUser = {
  id: string
  email: string
  full_name: string
  role: Role
  customer_id: string | null
  active: boolean
}
const toUser = (r: RawUser): UserRow => ({
  id: r.id,
  email: r.email,
  fullName: r.full_name,
  role: r.role,
  customerId: r.customer_id,
  active: r.active,
})
const userCols = 'id, email, full_name, role, customer_id, active'

/** Serializa las operaciones de acceso de UN email (pedir/verificar códigos, registro). */
export async function lockEmail(tx: Db, email: string): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtextextended(${`auth:${email}`}, 0))`
}

export async function findUserByEmail(tx: Db, email: string): Promise<UserRow | null> {
  const [r] = await tx<RawUser[]>`select ${tx.unsafe(userCols)} from app_user where email = ${email}`
  return r ? toUser(r) : null
}

/** Lo necesario para validar una contraseña. Aparte de `findUserByEmail` para que el hash no circule por todos lados. */
export async function findCredentialsByEmail(
  tx: Db,
  email: string,
): Promise<{ user: UserRow; passwordHash: string | null } | null> {
  const [r] = await tx<(RawUser & { password_hash: string | null })[]>`
    select ${tx.unsafe(userCols)}, password_hash from app_user where email = ${email}`
  return r ? { user: toUser(r), passwordHash: r.password_hash } : null
}

export async function setPasswordHash(tx: Db, userId: string, hash: string): Promise<void> {
  await tx`update app_user set password_hash = ${hash} where id = ${userId}`
}

export async function findUserById(tx: Db, id: string): Promise<UserRow | null> {
  const [r] = await tx<RawUser[]>`select ${tx.unsafe(userCols)} from app_user where id = ${id}`
  return r ? toUser(r) : null
}

export async function insertUser(
  tx: Db,
  u: { id: string; email: string; fullName: string; role: Role; customerId: string | null },
): Promise<void> {
  await tx`insert into app_user (id, email, full_name, role, customer_id)
           values (${u.id}, ${u.email}, ${u.fullName}, ${u.role}, ${u.customerId})`
}

export async function setUserActive(tx: Db, userId: string, active: boolean): Promise<void> {
  await tx`update app_user set active = ${active} where id = ${userId}`
}

export async function countUsersWithRole(tx: Db, role: Role): Promise<number> {
  const [r] = await tx<{ n: number }[]>`select count(*)::int as n from app_user where role = ${role}`
  return r?.n ?? 0
}

export interface ChallengeRow {
  id: string
  purpose: ChallengePurpose
  codeHash: string
  expiresAt: Date
  attempts: number
  consumedAt: Date | null
}

export async function countChallengesSince(tx: Db, email: string, since: Date): Promise<number> {
  const [r] = await tx<{ n: number }[]>`
    select count(*)::int as n from otp_challenge where email = ${email} and created_at > ${since}`
  return r?.n ?? 0
}

export async function insertChallenge(
  tx: Db,
  c: {
    id: string
    email: string
    codeHash: string
    expiresAt: Date
    createdAt: Date
    purpose: ChallengePurpose
  },
): Promise<void> {
  await tx`insert into otp_challenge (id, email, code_hash, expires_at, created_at, purpose)
           values (${c.id}, ${c.email}, ${c.codeHash}, ${c.expiresAt}, ${c.createdAt}, ${c.purpose})`
}

/** El código más reciente del email, bloqueado para que dos verificaciones no compitan. */
export async function lockLatestChallenge(tx: Db, email: string): Promise<ChallengeRow | null> {
  const [r] = await tx<
    {
      id: string
      purpose: ChallengePurpose
      code_hash: string
      expires_at: Date
      attempts: number
      consumed_at: Date | null
    }[]
  >`select id, purpose, code_hash, expires_at, attempts, consumed_at from otp_challenge
    where email = ${email} order by seq desc limit 1 for update`
  return r
    ? {
        id: r.id,
        purpose: r.purpose,
        codeHash: r.code_hash,
        expiresAt: r.expires_at,
        attempts: r.attempts,
        consumedAt: r.consumed_at,
      }
    : null
}

export async function bumpChallengeAttempts(tx: Db, id: string): Promise<void> {
  await tx`update otp_challenge set attempts = attempts + 1 where id = ${id}`
}

export async function consumeChallenge(tx: Db, id: string, at: Date): Promise<void> {
  await tx`update otp_challenge set consumed_at = ${at} where id = ${id}`
}

export async function insertSession(
  tx: Db,
  s: { id: string; userId: string; tokenHash: string; expiresAt: Date; createdAt: Date },
): Promise<void> {
  await tx`insert into session (id, user_id, token_hash, expires_at, created_at)
           values (${s.id}, ${s.userId}, ${s.tokenHash}, ${s.expiresAt}, ${s.createdAt})`
}

export interface SessionWithUser {
  expiresAt: Date
  revokedAt: Date | null
  user: UserRow
}

export async function findSessionByTokenHash(
  tx: Db | import('./index').Sql,
  tokenHash: string,
): Promise<SessionWithUser | null> {
  const [r] = await (tx as Db)<(RawUser & { expires_at: Date; revoked_at: Date | null; user_id: string })[]>`
    select s.expires_at, s.revoked_at, u.id, u.email, u.full_name, u.role, u.customer_id, u.active
    from session s join app_user u on u.id = s.user_id where s.token_hash = ${tokenHash}`
  return r ? { expiresAt: r.expires_at, revokedAt: r.revoked_at, user: toUser(r) } : null
}

export async function revokeSessionByTokenHash(tx: Db, tokenHash: string, at: Date): Promise<void> {
  await tx`update session set revoked_at = ${at} where token_hash = ${tokenHash} and revoked_at is null`
}

export async function revokeUserSessions(tx: Db, userId: string, at: Date): Promise<void> {
  await tx`update session set revoked_at = ${at} where user_id = ${userId} and revoked_at is null`
}

// ───────────── verificación de correo y límites acumulados (migración 0003) ─────────────

export interface PendingRegistration {
  email: string
  fullName: string
  phone: string
  passwordHash: string
  consentAt: Date
  expiresAt: Date
}

/** El último intento sobre un email reemplaza al anterior. */
export async function upsertPendingRegistration(
  tx: Db,
  p: PendingRegistration & { createdAt: Date },
): Promise<void> {
  await tx`
    insert into pending_registration (email, full_name, phone, password_hash, consent_at, expires_at, created_at)
    values (${p.email}, ${p.fullName}, ${p.phone}, ${p.passwordHash}, ${p.consentAt}, ${p.expiresAt}, ${p.createdAt})
    on conflict (email) do update set full_name = excluded.full_name, phone = excluded.phone,
      password_hash = excluded.password_hash,
      consent_at = excluded.consent_at, expires_at = excluded.expires_at, created_at = excluded.created_at`
}

export async function takePendingRegistration(tx: Db, email: string): Promise<PendingRegistration | null> {
  const [r] = await tx<
    {
      email: string
      full_name: string
      phone: string
      password_hash: string
      consent_at: Date
      expires_at: Date
    }[]
  >`delete from pending_registration where email = ${email}
    returning email, full_name, phone, password_hash, consent_at, expires_at`
  return r
    ? {
        email: r.email,
        fullName: r.full_name,
        phone: r.phone,
        passwordHash: r.password_hash,
        consentAt: r.consent_at,
        expiresAt: r.expires_at,
      }
    : null
}

export type AttemptKind = 'request' | 'verify_fail' | 'login_fail'

export async function recordAttempt(
  tx: Db,
  a: { kind: AttemptKind; email: string; ip: string | null; at: Date },
): Promise<void> {
  await tx`insert into auth_attempt (kind, email, ip, at) values (${a.kind}, ${a.email}, ${a.ip}, ${a.at})`
}

export async function countAttemptsByEmail(
  tx: Db,
  kind: AttemptKind,
  email: string,
  since: Date,
): Promise<number> {
  const [r] = await tx<{ n: number }[]>`
    select count(*)::int as n from auth_attempt where kind = ${kind} and email = ${email} and at > ${since}`
  return r?.n ?? 0
}

export async function countAttemptsByIp(tx: Db, kind: AttemptKind, ip: string, since: Date): Promise<number> {
  const [r] = await tx<{ n: number }[]>`
    select count(*)::int as n from auth_attempt where kind = ${kind} and ip = ${ip} and at > ${since}`
  return r?.n ?? 0
}

export async function markEmailVerified(tx: Db, userId: string, at: Date): Promise<void> {
  await tx`update app_user set email_verified_at = ${at} where id = ${userId} and email_verified_at is null`
}

export async function insertVerifiedCustomerUser(
  tx: Db,
  v: {
    customerId: string
    userId: string
    email: string
    fullName: string
    phone: string
    passwordHash: string
    consentAt: Date
    verifiedAt: Date
  },
): Promise<void> {
  await tx`insert into customer (id, full_name, phone, email, consent_at)
           values (${v.customerId}, ${v.fullName}, ${v.phone}, ${v.email}, ${v.consentAt})`
  await tx`insert into app_user (id, email, full_name, role, customer_id, email_verified_at, password_hash)
           values (${v.userId}, ${v.email}, ${v.fullName}, 'customer', ${v.customerId}, ${v.verifiedAt}, ${v.passwordHash})`
}

/** Tras restablecer la contraseña con el correo probado, el dueño legítimo recupera el acceso sin esperar. */
export async function clearAttempts(tx: Db, kind: AttemptKind, email: string): Promise<void> {
  await tx`delete from auth_attempt where kind = ${kind} and email = ${email}`
}
