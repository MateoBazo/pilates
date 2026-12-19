'use server'

import {
  adjustCredits,
  cancelBooking,
  cancelSession,
  completeRegistration,
  createSession,
  createTemplate,
  findCustomerByEmail,
  type LoginResult,
  login,
  logout,
  markAttendance,
  materializeSessions,
  type PaymentMethod,
  paymentMethods,
  recordManualPayment,
  registerCustomer,
  requestPasswordReset,
  requireActor,
  reserveSeat,
  resetPassword,
  retireTemplate,
  searchCustomers,
  setTemplateActiveStatus,
  voidPayment,
} from '@pilates/api'
import { addDays, DomainError, localDateOf, localInstant } from '@pilates/domain'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { bookingUrl } from '@/lib/booking-url'
import { sessionCookie, sessionCookieName } from '@/lib/cookie'
import { logError } from '@/lib/log'
import { userMessage } from '@/lib/messages'
import { safeNext, withNext } from '@/lib/next-path'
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
// Las contraseñas llegan SOLO en el cuerpo del formulario: nunca se ponen en una URL, ni en un log, ni en un
// mensaje de error. Ante un error se redirige con el CÓDIGO del error (jamás con texto libre).

/** Guarda la sesión en la cookie y devuelve a dónde ir según el rol. */
async function startSession(result: LoginResult, next: string | null = null): Promise<string> {
  const c = await container()
  const spec = sessionCookie(c.production, result.expiresAt)
  ;(await cookies()).set(spec.name, result.token, spec.options)
  // Solo los clientes vuelven a la clase que querían reservar; el personal siempre va a su panel.
  return result.actor.role === 'customer' ? (next ?? '/mis-reservas') : '/admin'
}

export async function loginAction(form: FormData): Promise<void> {
  const c = await container()
  const next = safeNext(text(form, 'next'))
  let destination: string
  try {
    const result = await login(c.auth, text(form, 'email'), text(form, 'password'), {
      ip: await requestClientIp(),
    })
    destination = await startSession(result, next)
  } catch (e) {
    if (!(e instanceof DomainError)) logError('acceso', e)
    redirect(`/ingresar${q({ e: codeOf(e), ...(next ? { next } : {}) })}`)
  }
  redirect(destination)
}

export async function registerAction(form: FormData): Promise<void> {
  const c = await container()
  const email = text(form, 'email')
  const password = text(form, 'password')
  const next = safeNext(text(form, 'next'))
  const keep = next ? { next } : {}
  if (password !== text(form, 'password2')) redirect(`/registro${q({ e: 'PASSWORD_MISMATCH', ...keep })}`)
  try {
    await registerCustomer(
      c.auth,
      {
        email,
        fullName: text(form, 'fullName'),
        phone: text(form, 'phone'),
        password,
        consent: form.get('consent') === 'on',
      },
      { ip: await requestClientIp() },
    )
  } catch (e) {
    if (!(e instanceof DomainError)) logError('registro', e)
    redirect(`/registro${q({ e: codeOf(e), ...keep })}`)
  }
  redirect(`/verificar${q({ email, ...keep })}`)
}

/** Verifica el correo con el código y recién ahí crea la cuenta y abre la sesión. */
export async function verifyEmailAction(form: FormData): Promise<void> {
  const c = await container()
  const email = text(form, 'email')
  const next = safeNext(text(form, 'next'))
  let destination: string
  try {
    const result = await completeRegistration(c.auth, email, text(form, 'code').replace(/\s/g, ''), {
      ip: await requestClientIp(),
    })
    destination = await startSession(result, next)
  } catch (e) {
    if (!(e instanceof DomainError)) logError('verificación', e)
    redirect(`/verificar${q({ email, e: codeOf(e), ...(next ? { next } : {}) })}`)
  }
  redirect(destination)
}

export async function requestResetAction(form: FormData): Promise<void> {
  const c = await container()
  const email = text(form, 'email')
  let error: string | null = null
  try {
    await requestPasswordReset(c.auth, email, { ip: await requestClientIp() })
  } catch (e) {
    // Se avisa de límites y entradas inválidas; NUNCA de si el correo existe (misma respuesta en ambos casos).
    const code = codeOf(e)
    if (code === 'AUTH_RATE_LIMITED' || code === 'AUTH_INVALID_INPUT') error = code
    else logError('recuperar', e)
  }
  if (error) redirect(`/recuperar${q({ e: error })}`)
  redirect(`/recuperar/codigo${q({ email })}`)
}

export async function resetPasswordAction(form: FormData): Promise<void> {
  const c = await container()
  const email = text(form, 'email')
  const password = text(form, 'password')
  if (password !== text(form, 'password2')) {
    redirect(`/recuperar/codigo${q({ email, e: 'PASSWORD_MISMATCH' })}`)
  }
  let destination: string
  try {
    const result = await resetPassword(c.auth, email, text(form, 'code').replace(/\s/g, ''), password, {
      ip: await requestClientIp(),
    })
    destination = await startSession(result)
  } catch (e) {
    if (!(e instanceof DomainError)) logError('recuperar', e)
    redirect(`/recuperar/codigo${q({ email, e: codeOf(e) })}`)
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
    const made = await reserveSeat(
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
    // Paso final del asistente de la portada: confirmación + aviso por WhatsApp
    target = bookingUrl({ reservada: made.bookingId })
  } catch (e) {
    if (e instanceof DomainError && e.code === 'AUTH_UNAUTHENTICATED') {
      redirect(withNext('/ingresar', safeNext(`/clases/${sessionId}?camilla=${text(form, 'resourceId')}`)))
    }
    // Si algo falló (camilla ocupada, sin créditos…) se vuelve al paso de la camilla de esa misma clase
    target = bookingUrl({ clase: sessionId, e: codeOf(e) })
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

// ─────────────────────────── cobros en recepción ───────────────────────────
// El id del cliente va en la URL (no su correo: es un dato personal que acabaría en historiales y logs).

export async function searchCustomerAction(form: FormData): Promise<void> {
  const c = await container()
  let target: string
  try {
    const actor = await currentActor()
    if (!actor) throw new DomainError('AUTH_UNAUTHENTICATED', 'Ingresa')
    const found = await findCustomerByEmail({ sql: c.sql, clock: c.clock }, actor, text(form, 'email'))
    target = found
      ? `/admin/cobros${q({ c: found.customerId })}`
      : `/admin/cobros${q({ e: 'NOT_FOUND_CUSTOMER' })}`
  } catch (e) {
    target = `/admin/cobros${q({ e: codeOf(e) })}`
  }
  redirect(target)
}

export async function chargeAction(form: FormData): Promise<void> {
  const c = await container()
  const customerId = text(form, 'customerId')
  let target: string
  try {
    const actor = await currentActor()
    if (!actor) throw new DomainError('AUTH_UNAUTHENTICATED', 'Ingresa')
    // El paquete (precio, créditos, vigencia) sale de la configuración del estudio, nunca del navegador.
    const pkg = c.studio.config.packages.find((p) => p.active !== false && p.id === text(form, 'packageId'))
    if (!pkg) throw new DomainError('PAYMENT_INVALID', 'Paquete desconocido')
    const method = text(form, 'method')
    if (!(paymentMethods as readonly string[]).includes(method)) {
      throw new DomainError('PAYMENT_INVALID', 'Método de pago inválido')
    }
    await recordManualPayment(
      { sql: c.sql, clock: c.clock },
      {
        actor,
        idempotencyKey: text(form, 'idempotencyKey'),
        customerId,
        package: pkg,
        method: method as PaymentMethod,
        reference: text(form, 'reference'),
      },
    )
    target = `/admin/cobros${q({ c: customerId, ok: 'charged' })}`
  } catch (e) {
    target = `/admin/cobros${q({ c: customerId, e: codeOf(e) })}`
  }
  redirect(target)
}

export async function voidPaymentAction(form: FormData): Promise<void> {
  const c = await container()
  const customerId = text(form, 'customerId')
  let target: string
  try {
    const actor = await currentActor()
    if (!actor) throw new DomainError('AUTH_UNAUTHENTICATED', 'Ingresa')
    await voidPayment(
      { sql: c.sql, clock: c.clock },
      { actor, paymentId: text(form, 'paymentId'), reason: text(form, 'reason') },
    )
    target = `/admin/cobros${q({ c: customerId, ok: 'voided' })}`
  } catch (e) {
    target = `/admin/cobros${q({ c: customerId, e: codeOf(e) })}`
  }
  redirect(target)
}

// ─────────────────────────── asistencia ───────────────────────────

export async function markAttendanceAction(form: FormData): Promise<void> {
  const c = await container()
  const sessionId = text(form, 'sessionId')
  let target: string
  try {
    const actor = await currentActor()
    if (!actor) throw new DomainError('AUTH_UNAUTHENTICATED', 'Ingresa')
    await markAttendance(
      { sql: c.sql, clock: c.clock },
      { actor, bookingId: text(form, 'bookingId'), attended: text(form, 'attended') === 'yes' },
    )
    target = `/admin/clases/${encodeURIComponent(sessionId)}${q({ ok: 'attendance' })}`
  } catch (e) {
    target = `/admin/clases/${encodeURIComponent(sessionId)}${q({ e: codeOf(e) })}`
  }
  redirect(target)
}

// ─────────────────────────── horarios y clases (class:manage) ───────────────────────────

/** Ejecuta una acción del equipo y vuelve a /admin/horarios con el resultado (solo códigos y números en la URL). */
async function scheduleAction(
  run: (ctx: {
    c: Awaited<ReturnType<typeof container>>
    actor: NonNullable<Awaited<ReturnType<typeof currentActor>>>
  }) => Promise<Record<string, string>>,
): Promise<void> {
  const c = await container()
  let target: string
  try {
    const actor = await currentActor()
    if (!actor) throw new DomainError('AUTH_UNAUTHENTICATED', 'Ingresa')
    target = `/admin/horarios${q(await run({ c, actor }))}`
  } catch (e) {
    if (!(e instanceof DomainError)) logError('horarios', e)
    target = `/admin/horarios${q({ e: codeOf(e) })}`
  }
  redirect(target)
}

const knownClassType = (c: Awaited<ReturnType<typeof container>>, id: string) =>
  c.studio.config.classTypes.some((t) => t.id === id)

export async function createTemplateAction(form: FormData): Promise<void> {
  await scheduleAction(async ({ c, actor }) => {
    const classTypeId = text(form, 'classTypeId')
    if (!knownClassType(c, classTypeId))
      throw new DomainError('SCHEDULE_INVALID', 'Tipo de clase desconocido')
    await createTemplate({ sql: c.sql }, actor, {
      title: text(form, 'title'),
      classTypeId,
      weekday: Number(text(form, 'weekday')),
      startTime: text(form, 'startTime'),
      durationMinutes: Number(text(form, 'durationMinutes')),
    })
    return { ok: 'template-created' }
  })
}

export async function retireTemplateAction(form: FormData): Promise<void> {
  await scheduleAction(async ({ c, actor }) => {
    const r = await retireTemplate({ sql: c.sql, clock: c.clock }, actor, text(form, 'templateId'))
    return { ok: 'template-retired', n: String(r.cancelledSessions), k: String(r.keptWithBookings) }
  })
}

export async function reactivateTemplateAction(form: FormData): Promise<void> {
  await scheduleAction(async ({ c, actor }) => {
    await setTemplateActiveStatus({ sql: c.sql }, actor, text(form, 'templateId'), true)
    return { ok: 'template-reactivated' }
  })
}

/** Genera las clases de los horarios activos para las próximas 4 semanas (repetirlo no duplica nada). */
export async function generateClassesAction(): Promise<void> {
  await scheduleAction(async ({ c, actor }) => {
    const from = localDateOf(c.clock.now(), c.studio.config.timezone)
    const r = await materializeSessions({ sql: c.sql, clock: c.clock }, actor, {
      timezone: c.studio.config.timezone,
      fromDate: from,
      toDate: addDays(from, 27),
    })
    return { ok: 'generated', n: String(r.created) }
  })
}

export async function createSessionAction(form: FormData): Promise<void> {
  await scheduleAction(async ({ c, actor }) => {
    const classTypeId = text(form, 'classTypeId')
    if (!knownClassType(c, classTypeId))
      throw new DomainError('SCHEDULE_INVALID', 'Tipo de clase desconocido')
    await createSession({ sql: c.sql, clock: c.clock }, actor, {
      title: text(form, 'title'),
      classTypeId,
      startsAt: localInstant(text(form, 'date'), text(form, 'startTime'), c.studio.config.timezone),
      durationMinutes: Number(text(form, 'durationMinutes')),
    })
    return { ok: 'session-created' }
  })
}

// ─────────────────────────── clientes ───────────────────────────

export async function adjustCreditsAction(form: FormData): Promise<void> {
  const c = await container()
  const customerId = text(form, 'customerId')
  let target: string
  try {
    const actor = await currentActor()
    if (!actor) throw new DomainError('AUTH_UNAUTHENTICATED', 'Ingresa')
    const amount = Number(text(form, 'amount'))
    const sign = text(form, 'direction') === 'remove' ? -1 : 1
    await adjustCredits(
      { sql: c.sql, clock: c.clock },
      {
        actor,
        customerId,
        delta: sign * amount,
        reason: text(form, 'reason'),
        validityDays: text(form, 'validityDays') === '' ? undefined : Number(text(form, 'validityDays')),
        idempotencyKey: text(form, 'idempotencyKey'),
      },
    )
    target = `/admin/clientes/${encodeURIComponent(customerId)}${q({ ok: 'adjusted' })}`
  } catch (e) {
    target = `/admin/clientes/${encodeURIComponent(customerId)}${q({ e: codeOf(e) })}`
  }
  redirect(target)
}

export interface CustomerSearchState {
  /** Lo que se buscó (solo para volver a mostrarlo en el campo; nunca va en la URL). */
  q: string
  items: Array<{ customerId: string; fullName: string; email: string | null; phone: string }>
  error?: string
}

/** Búsqueda por POST: el nombre/correo/celular tecleado no queda en la URL, el historial ni los logs de acceso. */
export async function searchCustomersAction(
  _prev: CustomerSearchState,
  form: FormData,
): Promise<CustomerSearchState> {
  const q = text(form, 'q').slice(0, 100)
  try {
    const c = await container()
    const actor = await currentActor()
    if (!actor) throw new DomainError('AUTH_UNAUTHENTICATED', 'Ingresa')
    const found = await searchCustomers({ sql: c.sql }, actor, q)
    return {
      q,
      items: found.map((f) => ({
        customerId: f.customerId,
        fullName: f.fullName,
        email: f.email,
        phone: f.phone,
      })),
    }
  } catch (e) {
    if (!(e instanceof DomainError)) logError('clientes', e)
    return { q, items: [], error: userMessage(e) }
  }
}
