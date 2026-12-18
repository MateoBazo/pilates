import { getBookingsOf, getCreditBalance } from '@pilates/api'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { formatDay, formatTime } from '@/lib/format'
import { container, currentActor } from '@/lib/server'
import { btnGhost, Notice } from '@/lib/ui'
import { cancelBookingAction } from '../actions'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Mis reservas' }

const statusLabel: Record<string, string> = {
  held: 'Pendiente',
  confirmed: 'Confirmada',
  attended: 'Asististe',
  no_show: 'No asististe',
  cancelled: 'Cancelada',
  expired: 'Vencida',
}

export default async function MisReservas({
  searchParams,
}: {
  searchParams: Promise<{ e?: string; ok?: string }>
}) {
  const { e, ok } = await searchParams
  const actor = await currentActor()
  if (!actor) redirect('/ingresar')
  if (!actor.customerId) redirect('/admin')
  const c = await container()
  const { timezone } = c.studio.config
  const [bookings, credits] = await Promise.all([
    getBookingsOf(c, actor, actor.customerId),
    getCreditBalance(c, actor, actor.customerId),
  ])
  const now = c.clock.now()
  const upcoming = bookings
    .filter((b) => ['held', 'confirmed'].includes(b.status) && b.endsAt > now)
    .reverse()
  const past = bookings.filter((b) => !upcoming.includes(b))

  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight text-brand">Mis reservas</h1>
      <p className="mt-2 text-ink/70">
        Créditos disponibles: <strong className="tabular-nums">{credits}</strong>
      </p>
      <div className="mt-6">
        <Notice error={e} ok={ok} />
      </div>

      <h2 className="mt-4 text-xl font-semibold">Próximas</h2>
      {upcoming.length === 0 ? (
        <p className="mt-3 text-ink/60">
          No tienes clases reservadas.{' '}
          <Link href="/clases" className="font-medium text-brand underline">
            Ver clases
          </Link>
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {upcoming.map((b) => (
            <li
              key={b.bookingId}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink/10 bg-white px-4 py-3"
            >
              <span>
                <span className="font-medium">
                  {formatDay(b.startsAt, timezone)} · {formatTime(b.startsAt, timezone)}
                </span>
                <span className="ml-2 text-ink/70">
                  {b.title} · {b.resourceLabel}
                </span>
              </span>
              <form action={cancelBookingAction}>
                <input type="hidden" name="bookingId" value={b.bookingId} />
                <button type="submit" className={btnGhost}>
                  Cancelar
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}

      {past.length > 0 && (
        <>
          <h2 className="mt-10 text-xl font-semibold">Historial</h2>
          <ul className="mt-3 divide-y divide-ink/10 rounded-xl border border-ink/10 bg-white">
            {past.slice(0, 30).map((b) => (
              <li key={b.bookingId} className="flex items-center justify-between px-4 py-3 text-sm">
                <span>
                  {formatDay(b.startsAt, timezone)} · {formatTime(b.startsAt, timezone)} · {b.title}
                </span>
                <span className="text-ink/60">
                  {b.sessionStatus === 'cancelled' ? 'Clase cancelada' : (statusLabel[b.status] ?? b.status)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}
