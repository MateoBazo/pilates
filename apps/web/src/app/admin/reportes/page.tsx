import { getReport, type Report } from '@pilates/api'
import { addDays, can, DomainError, formatPercent, localDateOf } from '@pilates/domain'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { formatBob, formatDay, formatTime } from '@/lib/format'
import { userMessage } from '@/lib/messages'
import { container, currentActor } from '@/lib/server'
import { btn, input } from '@/lib/ui'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Reportes' }

const METHOD = { cash: 'Efectivo', transfer: 'Transferencia', qr: 'QR' } as const
const DATE = /^\d{4}-\d{2}-\d{2}$/

/** Primer y último día del mes de una fecha local "YYYY-MM-DD", moviéndose `shift` meses. */
function monthRange(date: string, shift = 0): { from: string; to: string } {
  const [y, m] = date.split('-').map(Number) as [number, number]
  const first = new Date(Date.UTC(y, m - 1 + shift, 1))
  const last = new Date(Date.UTC(y, m + shift, 0))
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) }
}

export default async function Reportes({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>
}) {
  const sp = await searchParams
  const actor = await currentActor()
  if (!actor) redirect('/ingresar')
  if (!can(actor.role, 'report:view')) redirect(actor.role === 'customer' ? '/mis-reservas' : '/admin')
  const app = await container()
  const { timezone } = app.studio.config
  const today = localDateOf(app.clock.now(), timezone)
  const thisMonth = monthRange(today)
  const from = sp.from && DATE.test(sp.from) ? sp.from : thisMonth.from
  const to = sp.to && DATE.test(sp.to) ? sp.to : thisMonth.to

  let report: Report | null = null
  let error: string | null = null
  try {
    report = await getReport({ sql: app.sql }, actor, { timezone, fromDate: from, toDate: to })
  } catch (e) {
    if (!(e instanceof DomainError)) throw e
    error = userMessage(e)
  }

  const presets = [
    { label: 'Este mes', ...thisMonth },
    { label: 'Mes pasado', ...monthRange(today, -1) },
    { label: 'Últimos 7 días', from: addDays(today, -6), to: today },
    { label: 'Últimos 30 días', from: addDays(today, -29), to: today },
  ]
  const card = 'rounded-xl border border-ink/10 bg-white p-4'

  return (
    <>
      <Link href="/admin" className="text-sm text-brand">
        ← Panel
      </Link>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-brand">Reportes</h1>
      <p className="mt-2 text-ink/70">
        Días del estudio ({timezone}). Los ingresos no incluyen pagos anulados.
      </p>

      <form method="get" className="mt-6 flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="from" className="block text-sm font-medium">
            Desde
          </label>
          <input id="from" name="from" type="date" required defaultValue={from} className={`mt-1 ${input}`} />
        </div>
        <div>
          <label htmlFor="to" className="block text-sm font-medium">
            Hasta
          </label>
          <input id="to" name="to" type="date" required defaultValue={to} className={`mt-1 ${input}`} />
        </div>
        <button type="submit" className={btn}>
          Ver
        </button>
      </form>
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {presets.map((p) => (
          <Link
            key={p.label}
            href={`/admin/reportes?from=${p.from}&to=${p.to}`}
            className="text-brand underline"
          >
            {p.label}
          </Link>
        ))}
      </p>

      {error && (
        <p
          role="alert"
          className="mt-6 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900"
        >
          {error}
        </p>
      )}

      {report && (
        <>
          <section className="mt-8 grid gap-3 sm:grid-cols-4">
            <div className={card}>
              <p className="text-sm text-ink/60">Ingresos</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">
                {formatBob(report.income.totalCents)}
              </p>
              <p className="text-sm text-ink/60">{report.income.paymentsCount} pagos</p>
            </div>
            <div className={card}>
              <p className="text-sm text-ink/60">Créditos vendidos</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{report.income.creditsSold}</p>
              {report.income.voidedCount > 0 && (
                <p className="text-sm text-ink/60">{report.income.voidedCount} pagos anulados</p>
              )}
            </div>
            <div className={card}>
              <p className="text-sm text-ink/60">Ocupación</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">
                {formatPercent(report.summary.occupancy)}
              </p>
              <p className="text-sm text-ink/60">
                {report.summary.booked} reservas en{' '}
                {report.summary.sessions - report.summary.cancelledSessions} clases
              </p>
            </div>
            <div className={card}>
              <p className="text-sm text-ink/60">Asistencia</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">
                {formatPercent(report.summary.attendanceRate)}
              </p>
              <p className="text-sm text-ink/60">
                {report.summary.attended} asistieron · {report.summary.noShow} no vinieron
              </p>
            </div>
          </section>

          <h2 className="mt-10 text-xl font-semibold">Ingresos por método</h2>
          {report.income.byMethod.length === 0 ? (
            <p className="mt-3 text-ink/60">No hubo pagos en este período.</p>
          ) : (
            <ul className="mt-3 divide-y divide-ink/10 rounded-xl border border-ink/10 bg-white">
              {report.income.byMethod.map((m) => (
                <li key={m.method} className="flex items-center justify-between px-4 py-2 text-sm">
                  <span>
                    {METHOD[m.method]} · {m.count} {m.count === 1 ? 'pago' : 'pagos'}
                  </span>
                  <span className="font-medium tabular-nums">{formatBob(m.cents)}</span>
                </li>
              ))}
            </ul>
          )}

          <h2 className="mt-10 text-xl font-semibold">Clases</h2>
          {report.sessions.length === 0 ? (
            <p className="mt-3 text-ink/60">No hubo clases en este período.</p>
          ) : (
            <div className="mt-3 overflow-x-auto rounded-xl border border-ink/10 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="text-ink/60">
                  <tr>
                    <th className="px-4 py-2 font-medium">Clase</th>
                    <th className="px-4 py-2 text-right font-medium">Reservas</th>
                    <th className="px-4 py-2 text-right font-medium">Asistieron</th>
                    <th className="px-4 py-2 text-right font-medium">No vinieron</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink/10">
                  {report.sessions.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-2">
                        <Link href={`/admin/clases/${s.id}`} className="text-brand underline">
                          {formatDay(s.startsAt, timezone)} {formatTime(s.startsAt, timezone)}
                        </Link>{' '}
                        · {s.title}
                        {s.status === 'cancelled' && <span className="ml-2 text-red-700">Cancelada</span>}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {s.status === 'cancelled' ? '—' : `${s.booked}/${s.capacity}`}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">{s.attended}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{s.noShow}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  )
}
