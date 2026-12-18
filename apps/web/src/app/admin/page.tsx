import { getOutboxHealth, getSchedule } from '@pilates/api'
import { can } from '@pilates/domain'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { dayKey, formatDay, formatTime } from '@/lib/format'
import { container, currentActor } from '@/lib/server'
import { Notice } from '@/lib/ui'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Panel' }

export default async function Admin({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; e?: string }>
}) {
  const { ok, e } = await searchParams
  const actor = await currentActor()
  if (!actor) redirect('/ingresar')
  if (actor.role === 'customer' || !can(actor.role, 'booking:view:any')) redirect('/mis-reservas')
  const c = await container()
  const { timezone } = c.studio.config
  const from = new Date(c.clock.now().getTime() - 6 * 3_600_000)
  const sessions = await getSchedule(c, { from, to: new Date(from.getTime() + 8 * 86_400_000) })
  const health = can(actor.role, 'studio:settings') ? await getOutboxHealth(c, actor) : null
  const byDay = new Map<string, typeof sessions>()
  for (const s of sessions)
    byDay.set(dayKey(s.startsAt, timezone), [...(byDay.get(dayKey(s.startsAt, timezone)) ?? []), s])

  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight text-brand">Panel del estudio</h1>
      <p className="mt-2 text-ink/70">Sesión: {actor.role}. Clases de los próximos 7 días.</p>
      <div className="mt-6">
        <Notice error={e} ok={ok} />
        {health && health.failed > 0 && (
          <p
            role="alert"
            className="mb-6 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            {health.failed}{' '}
            {health.failed === 1
              ? 'aviso por correo no se pudo enviar'
              : 'avisos por correo no se pudieron enviar'}
            . Revisa la configuración del correo (SMTP) del estudio.
          </p>
        )}
      </div>
      <div className="space-y-8">
        {[...byDay.entries()].map(([key, list]) => (
          <section key={key}>
            <h2 className="text-sm font-medium uppercase tracking-wide text-ink/50">
              {formatDay((list[0] as (typeof list)[number]).startsAt, timezone)}
            </h2>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {list.map((s) => (
                <li key={s.id}>
                  <Link
                    href={`/admin/clases/${s.id}`}
                    className="flex items-center justify-between rounded-xl border border-ink/10 bg-white px-4 py-3 hover:border-brand/40"
                  >
                    <span>
                      <span className="font-medium tabular-nums">{formatTime(s.startsAt, timezone)}</span>
                      <span className="ml-3 text-ink/70">{s.title}</span>
                    </span>
                    <span
                      className={`text-sm tabular-nums ${s.status === 'cancelled' ? 'text-red-700' : 'text-brand'}`}
                    >
                      {s.status === 'cancelled' ? 'Cancelada' : `${s.taken}/${s.capacity}`}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {byDay.size === 0 && <p className="text-ink/60">No hay clases en este período.</p>}
      </div>
    </>
  )
}
