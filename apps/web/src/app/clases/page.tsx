import { getSchedule } from '@pilates/api'
import Link from 'next/link'
import { dayKey, formatDay, formatTime } from '@/lib/format'
import { container } from '@/lib/server'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Clases' }

export default async function Clases() {
  const c = await container()
  const { timezone, policies } = c.studio.config
  const now = c.clock.now()
  const horizon = new Date(now.getTime() + policies.maxAdvanceBookingDays * 86_400_000)
  const sessions = (await getSchedule(c, { from: now, to: horizon })).filter((s) => s.status === 'scheduled')

  const byDay = new Map<string, typeof sessions>()
  for (const s of sessions) {
    const k = dayKey(s.startsAt, timezone)
    byDay.set(k, [...(byDay.get(k) ?? []), s])
  }

  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight text-brand">Clases</h1>
      <p className="mt-2 text-ink/60">
        Puedes reservar hasta {policies.maxAdvanceBookingDays} días antes. Elige tu camilla en la clase.
      </p>
      {byDay.size === 0 && <p className="mt-8 text-ink/60">No hay clases publicadas por ahora.</p>}
      <div className="mt-8 space-y-8">
        {[...byDay.entries()].map(([key, list]) => (
          <section key={key} aria-labelledby={`d-${key}`}>
            <h2 id={`d-${key}`} className="text-sm font-medium uppercase tracking-wide text-ink/50">
              {formatDay((list[0] as (typeof list)[number]).startsAt, timezone)}
            </h2>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {list.map((s) => (
                <li key={s.id}>
                  <Link
                    href={`/clases/${s.id}`}
                    className="flex items-center justify-between rounded-xl border border-ink/10 bg-white px-4 py-3 transition-colors hover:border-brand/40"
                  >
                    <span>
                      <span className="font-medium tabular-nums">{formatTime(s.startsAt, timezone)}</span>
                      <span className="ml-3 text-ink/70">{s.title}</span>
                    </span>
                    <span
                      className={`text-sm tabular-nums ${s.available === 0 ? 'text-red-700' : 'text-brand'}`}
                    >
                      {s.available === 0 ? 'Completa' : `${s.available} de ${s.capacity}`}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  )
}
