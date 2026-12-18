import { getAttendees, getSession } from '@pilates/api'
import { can } from '@pilates/domain'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { formatDay, formatTime } from '@/lib/format'
import { container, currentActor } from '@/lib/server'
import { Notice } from '@/lib/ui'
import { cancelSessionAction, markAttendanceAction } from '../../../actions'

export const dynamic = 'force-dynamic'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function AdminClase({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ e?: string; ok?: string }>
}) {
  const { id } = await params
  const { e, ok } = await searchParams
  if (!UUID.test(id)) notFound()
  const actor = await currentActor()
  if (!actor) redirect('/ingresar')
  if (actor.role === 'customer' || !can(actor.role, 'booking:view:any')) redirect('/mis-reservas')
  const c = await container()
  const { timezone } = c.studio.config
  const session = await getSession(c, id)
  if (!session) notFound()
  const attendees = await getAttendees(c, actor, id)
  const canManage = can(actor.role, 'class:manage')
  const canMark =
    can(actor.role, 'attendance:mark') && session.status === 'scheduled' && c.clock.now() >= session.startsAt

  return (
    <>
      <Link href="/admin" className="text-sm text-brand">
        ← Panel
      </Link>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-brand">{session.title}</h1>
      <p className="mt-1 text-ink/70">
        {formatDay(session.startsAt, timezone)} · {formatTime(session.startsAt, timezone)} a{' '}
        {formatTime(session.endsAt, timezone)}
        {session.status === 'cancelled' && <span className="ml-2 font-medium text-red-700">Cancelada</span>}
      </p>
      <div className="mt-6">
        <Notice error={e} ok={ok} />
      </div>

      <h2 className="mt-4 text-xl font-semibold">
        Asistentes ({attendees.length}/{session.capacity})
      </h2>
      {attendees.length === 0 ? (
        <p className="mt-3 text-ink/60">Nadie reservó todavía.</p>
      ) : (
        <ul className="mt-3 divide-y divide-ink/10 rounded-xl border border-ink/10 bg-white">
          {attendees.map((a) => (
            <li key={a.bookingId} className="flex items-center justify-between px-4 py-3 text-sm">
              <span>
                <strong>{a.resourceLabel}</strong> · {a.fullName}
              </span>
              <span className="flex items-center gap-3">
                <span className="text-ink/60">{a.phone}</span>
                {a.status === 'attended' && <span className="font-medium text-emerald-700">Asistió</span>}
                {a.status === 'no_show' && <span className="font-medium text-red-700">No vino</span>}
              </span>
              {canMark && (
                <form action={markAttendanceAction} className="flex gap-2">
                  <input type="hidden" name="sessionId" value={id} />
                  <input type="hidden" name="bookingId" value={a.bookingId} />
                  <button
                    type="submit"
                    name="attended"
                    value="yes"
                    disabled={a.status === 'attended'}
                    className="min-h-9 rounded-lg border border-emerald-300 px-3 text-emerald-800 disabled:opacity-40"
                  >
                    Asistió
                  </button>
                  <button
                    type="submit"
                    name="attended"
                    value="no"
                    disabled={a.status === 'no_show'}
                    className="min-h-9 rounded-lg border border-red-300 px-3 text-red-800 disabled:opacity-40"
                  >
                    No vino
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}

      {canManage && session.status === 'scheduled' && (
        <form action={cancelSessionAction} className="mt-10 rounded-xl border border-red-200 bg-red-50 p-4">
          <h2 className="font-semibold text-red-900">Cancelar esta clase</h2>
          <p className="mt-1 text-sm text-red-900/80">
            Se cancelan todas las reservas y se devuelve el crédito a cada persona, aunque falte poco para la
            clase.
          </p>
          <input type="hidden" name="sessionId" value={id} />
          <label htmlFor="reason" className="mt-3 block text-sm font-medium">
            Motivo (se guarda)
          </label>
          <input
            id="reason"
            name="reason"
            required
            maxLength={120}
            className="mt-1 min-h-11 w-full rounded-lg border border-red-300 bg-white px-3"
          />
          <button
            type="submit"
            className="mt-3 inline-flex min-h-11 items-center rounded-lg bg-red-700 px-5 text-sm font-medium text-white"
          >
            Cancelar clase y devolver créditos
          </button>
        </form>
      )}
    </>
  )
}
