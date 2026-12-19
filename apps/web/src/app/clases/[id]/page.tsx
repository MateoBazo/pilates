import { getCreditBalance, getSeatMap, getSession } from '@pilates/api'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { formatDay, formatTime } from '@/lib/format'
import { safeNext, withNext } from '@/lib/next-path'
import { container, currentActor } from '@/lib/server'
import { Notice } from '@/lib/ui'
import { reserveAction } from '../../actions'

export const dynamic = 'force-dynamic'

export default async function Clase({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ e?: string }>
}) {
  const { id } = await params
  const { e } = await searchParams
  const c = await container()
  const { timezone } = c.studio.config
  const session = await getSession(c, id)
  if (!session) notFound()
  const seats = await getSeatMap(c, id)
  const actor = await currentActor()
  const customerId = actor?.role === 'customer' ? actor.customerId : undefined
  const credits = customerId && actor ? await getCreditBalance(c, actor, customerId) : null
  const started = session.startsAt.getTime() <= c.clock.now().getTime()
  const cancelled = session.status === 'cancelled'
  const canBook = !!customerId && !started && !cancelled && (credits ?? 0) > 0

  return (
    <>
      <Link href="/clases" className="text-sm text-brand">
        ← Todas las clases
      </Link>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-brand">{session.title}</h1>
      <p className="mt-1 text-ink/70">
        {formatDay(session.startsAt, timezone)} · {formatTime(session.startsAt, timezone)} a{' '}
        {formatTime(session.endsAt, timezone)}
      </p>
      <div className="mt-6">
        <Notice error={e} />
      </div>

      {cancelled && <p className="rounded-lg bg-red-50 p-4 text-red-900">Esta clase fue cancelada.</p>}
      {started && !cancelled && <p className="rounded-lg bg-ink/5 p-4">Esta clase ya empezó.</p>}
      {!actor && !cancelled && !started && (
        <p className="mb-6 rounded-lg bg-ink/5 p-4">
          Para reservar necesitas una cuenta.{' '}
          <Link
            href={withNext('/ingresar', safeNext(`/clases/${id}`))}
            className="font-medium text-brand underline"
          >
            Ingresar
          </Link>{' '}
          o{' '}
          <Link
            href={withNext('/registro', safeNext(`/clases/${id}`))}
            className="font-medium text-brand underline"
          >
            registrarme
          </Link>
          .
        </p>
      )}
      {customerId && !started && !cancelled && (
        <p className="mb-6 text-sm text-ink/70">
          Tienes <strong className="tabular-nums">{credits}</strong> {credits === 1 ? 'crédito' : 'créditos'}.
          {credits === 0 && ' Compra un paquete en recepción para reservar.'}
        </p>
      )}

      <section aria-label="Camillas" className="mt-4">
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {seats.map((s) => {
            const base = 'flex min-h-20 w-full flex-col items-center justify-center rounded-xl border text-sm'
            if (s.taken) {
              return (
                <li key={s.resourceId}>
                  <div className={`${base} border-ink/10 bg-ink/5 text-ink/40`}>
                    <span className="font-medium">{s.label}</span>
                    <span className="text-xs">Ocupada</span>
                  </div>
                </li>
              )
            }
            if (!canBook) {
              return (
                <li key={s.resourceId}>
                  <div className={`${base} border-brand/20 bg-white text-brand`}>
                    <span className="font-medium">{s.label}</span>
                    <span className="text-xs">Libre</span>
                  </div>
                </li>
              )
            }
            return (
              <li key={s.resourceId}>
                <form action={reserveAction}>
                  <input type="hidden" name="sessionId" value={id} />
                  <input type="hidden" name="resourceId" value={s.resourceId} />
                  {/* Una clave por pantalla: si se envía dos veces (doble clic) se reserva una sola vez. */}
                  <input type="hidden" name="idempotencyKey" value={crypto.randomUUID()} />
                  <button
                    type="submit"
                    className={`${base} border-brand/40 bg-white text-brand transition-colors hover:bg-brand hover:text-white active:scale-[0.98]`}
                    aria-label={`Reservar ${s.label}`}
                  >
                    <span className="font-medium">{s.label}</span>
                    <span className="text-xs">Reservar</span>
                  </button>
                </form>
              </li>
            )
          })}
        </ul>
        <p className="mt-4 text-sm text-ink/60">
          Cancelando con más de {c.studio.config.policies.freeCancelHoursBefore} horas de anticipación
          recuperas tu crédito.
        </p>
      </section>
    </>
  )
}
