'use server'

import {
  cancelBooking,
  cancelSession,
  logout,
  registerCustomer,
  requestLoginCode,
  requireActor,
  reserveSeat,
  verifyLoginCode,
} from '@pilates/api'
import { DomainError } from '@pilates/domain'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { sessionCookie, sessionCookieName } from '@/lib/cookie'
import { logError } from '@/lib/log'
import { container, currentActor, requestClientIp } from '@/lib/server'

const text = (f: FormData, k: string) => {
  const v = f.get(k)
  return typeof v === 'string' ? v : ''
}
/** Código de error para la URL (solo el código estable, nunca el texto interno). */
const codeOf = (e: unknown) => (e instanceof DomainError ? e.code : 'UNEXPECTED')
const q = (params: Record<string, string>) => `?${new URLSearchParams(params).toString()}`

async function token(): Promise<string | undefined> {
  const c = await container()
  return (await cookies()).get(sessionCookieName(c.production))?.value
}

// ─────────────────────────── acceso ───────────────────────────

export async function requestCodeAction(form: FormData): Promise<void> {
  const c = await container()
  const email = text(form, 'email')
  let error: string | null = null
  try {
    await requestLoginCode(c.auth, email, { ip: await requestClientIp() })
  } catch (e) {
    // Se avisa de límites y entradas inválidas; NUNCA de si el correo existe (misma respuesta en ambos casos).
    const code = codeOf(e)
    if (code === 'AUTH_RATE_LIMITED' || code === 'AUTH_INVALID_INPUT') error = code
    else logError('acceso', e)
  }
  if (error) redirect(`/ingresar${q({ e: error })}`)
  redirect(`/ingresar/codigo${q({ email })}`)
}

export async function registerAction(form: FormData): Promise<void> {
  const c = await container()
  const email = text(form, 'email')
  try {
    await registerCustomer(
      c.auth,
      {
        email,
        fullName: text(form, 'fullName'),
        phone: text(form, 'phone'),
        consent: form.get('consent') === 'on',
      },
      { ip: await requestClientIp() },
    )
  } catch (e) {
    redirect(`/registro${q({ e: codeOf(e) })}`)
  }
  redirect(`/ingresar/codigo${q({ email, r: '1' })}`)
}

export async function verifyCodeAction(form: FormData): Promise<void> {
  const c = await container()
  const email = text(form, 'email')
  const isRegister = text(form, 'r') === '1'
  let destination: string
  try {
    const login = await verifyLoginCode(c.auth, email, text(form, 'code').replace(/\s/g, ''), {
      ip: await requestClientIp(),
    })
    const spec = sessionCookie(c.production, login.expiresAt)
    ;(await cookies()).set(spec.name, login.token, spec.options)
    destination = login.actor.role === 'customer' ? '/mis-reservas' : '/admin'
  } catch (e) {
    redirect(`/ingresar/codigo${q({ email, e: codeOf(e), ...(isRegister ? { r: '1' } : {}) })}`)
  }
  redirect(destination)
}

export async function logoutAction(): Promise<void> {
  const c = await container()
  const t = await token()
  if (t) await logout(c.auth, t)
  ;(await cookies()).delete(sessionCookieName(c.production))
  redirect('/')
}

// ─────────────────────────── reservas ───────────────────────────

export async function reserveAction(form: FormData): Promise<void> {
  const c = await container()
  const sessionId = text(form, 'sessionId')
  let target: string
  try {
    const actor = await requireActor(c.auth, await token())
    if (!actor.customerId) throw new DomainError('FORBIDDEN', 'Solo los clientes reservan desde aquí')
    await reserveSeat(
      { sql: c.sql, clock: c.clock },
      {
        actor,
        customerId: actor.customerId,
        sessionId,
        resourceId: text(form, 'resourceId'),
        idempotencyKey: text(form, 'idempotencyKey'),
        maxAdvanceBookingDays: c.studio.config.policies.maxAdvanceBookingDays,
      },
    )
    target = `/mis-reservas${q({ ok: 'reserved' })}`
  } catch (e) {
    if (e instanceof DomainError && e.code === 'AUTH_UNAUTHENTICATED') redirect('/ingresar')
    target = `/clases/${encodeURIComponent(sessionId)}${q({ e: codeOf(e) })}`
  }
  redirect(target)
}

export async function cancelBookingAction(form: FormData): Promise<void> {
  const c = await container()
  let target: string
  try {
    const actor = await requireActor(c.auth, await token())
    const out = await cancelBooking(
      { sql: c.sql, clock: c.clock },
      {
        actor,
        bookingId: text(form, 'bookingId'),
        policy: { freeCancelHoursBefore: c.studio.config.policies.freeCancelHoursBefore },
      },
    )
    target = `/mis-reservas${q({ ok: out.outcome === 'refund' ? 'cancelled' : 'cancelled-late' })}`
  } catch (e) {
    target = `/mis-reservas${q({ e: codeOf(e) })}`
  }
  redirect(target)
}

// ─────────────────────────── panel del estudio ───────────────────────────

export async function cancelSessionAction(form: FormData): Promise<void> {
  const c = await container()
  const sessionId = text(form, 'sessionId')
  let target: string
  try {
    const actor = await currentActor()
    if (!actor) throw new DomainError('AUTH_UNAUTHENTICATED', 'Ingresa')
    await cancelSession({ sql: c.sql, clock: c.clock }, actor, { sessionId, reason: text(form, 'reason') })
    target = `/admin${q({ ok: 'session-cancelled' })}`
  } catch (e) {
    target = `/admin/clases/${encodeURIComponent(sessionId)}${q({ e: codeOf(e) })}`
  }
  redirect(target)
}
