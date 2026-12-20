import { type Dashboard, getDashboard } from '@pilates/api'
import { can, change, formatPercent, pointsChange } from '@pilates/domain'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Badge, Bars, Card, Delta, Empty, Kpi, Meter } from '@/components/admin/widgets'
import { formatBob, formatTime } from '@/lib/format'
import { container, currentActor } from '@/lib/server'
import { Notice } from '@/lib/ui'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Resumen' }

const METHOD = { cash: 'Efectivo', transfer: 'Transferencia', qr: 'QR' } as const
const short = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('es-BO', { day: 'numeric', month: 'short', timeZone: tz })
    .format(d)
    .replace(/\./g, '')
const dayName = (d: Date, tz: string) => {
  const t = new Intl.DateTimeFormat('es-BO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: tz,
  }).format(d)
  return t.charAt(0).toUpperCase() + t.slice(1)
}
const credits = (n: number) => `${n} ${n === 1 ? 'crédito' : 'créditos'}`
const VERB: Record<string, string> = {
  confirmed: 'reservó',
  held: 'reservó',
  attended: 'asistió a',
  no_show: 'no vino a',
  cancelled: 'canceló',
}
const rel = (d: Date, now: Date) => {
  const days = Math.round((d.getTime() - now.getTime()) / 86_400_000)
  return days === 0 ? 'hoy' : days === 1 ? 'mañana' : days > 0 ? `en ${days} días` : `hace ${-days} días`
}

function stateOf(c: Dashboard['today']['classes'][number], now: Date) {
  if (c.status === 'cancelled') return { label: 'Cancelada', tone: 'bg-red-50 text-red-800' }
  if (c.endsAt <= now) return { label: 'Terminada', tone: 'bg-ink/10 text-ink/70' }
  if (c.startsAt <= now) return { label: 'En curso', tone: 'bg-accent text-ink' }
  return { label: 'Próxima', tone: 'bg-emerald-50 text-emerald-800' }
}

export default async function Resumen({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; e?: string }>
}) {
  const { ok, e } = await searchParams
  const actor = await currentActor()
  if (!actor) redirect('/ingresar')
  if (actor.role === 'customer' || !can(actor.role, 'booking:view:any')) redirect('/mis-reservas')
  const c = await container()
  const { timezone: tz, name } = c.studio.config
  const d = await getDashboard({ sql: c.sql, clock: c.clock }, actor, { timezone: tz })
  const now = d.generatedAt

  const todayClasses = d.today.classes
  const live = todayClasses.filter((x) => x.status === 'scheduled')
  const bookedToday = live.reduce((n, x) => n + x.booked, 0)
  const seatsToday = live.reduce((n, x) => n + x.capacity, 0)
  const p = d.period
  const attention = d.attention
  const attentionCount =
    attention.unmarked.length +
    attention.lowFill.length +
    (attention.expiring?.length ?? 0) +
    (attention.dormant?.length ?? 0)
  const noShowRate =
    p.current.attended + p.current.noShow === 0
      ? null
      : p.current.noShow / (p.current.attended + p.current.noShow)

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-ink/65">{dayName(now, tz)}</p>
          <h1 className="font-display text-3xl font-black uppercase tracking-tight sm:text-4xl">Resumen</h1>
          <p className="text-sm text-ink/65">{name}</p>
        </div>
        <Link
          href="/admin/agenda"
          className="inline-flex min-h-10 items-center rounded-full border border-ink/25 px-5 text-sm font-medium hover:bg-ink/5"
        >
          Ver agenda
        </Link>
      </header>

      <div className="mt-5">
        <Notice error={e} ok={ok} />
      </div>

      {/* Indicadores: hoy y últimos 30 días contra los 30 anteriores */}
      <section aria-label="Indicadores" className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          label="Hoy"
          value={seatsToday === 0 ? '—' : formatPercent(bookedToday / seatsToday)}
          sub={
            live.length === 0
              ? 'Sin clases hoy'
              : `${bookedToday} de ${seatsToday} camillas · ${live.length} ${live.length === 1 ? 'clase' : 'clases'}`
          }
        />
        {d.revenue ? (
          <Kpi
            label="Ingresos · 30 días"
            value={formatBob(d.revenue.current)}
            delta={<Delta change={change(d.revenue.current, d.revenue.previous)} />}
            sub={`${credits(d.revenue.creditsSold)} vendidos`}
          />
        ) : (
          <Kpi
            label="Reservas · 30 días"
            value={p.current.booked}
            delta={<Delta change={change(p.current.booked, p.previous.booked)} />}
            sub="en clases que ya se dieron"
          />
        )}
        <Kpi
          label="Ocupación · 30 días"
          value={formatPercent(p.current.occupancy)}
          delta={<Delta points={pointsChange(p.current.occupancy, p.previous.occupancy)} />}
          sub={`${p.current.sessions - p.current.cancelledSessions} clases`}
        />
        <Kpi
          label="Clientes activos · 30 días"
          value={p.activeCustomers.current}
          delta={<Delta change={change(p.activeCustomers.current, p.activeCustomers.previous)} />}
          sub={`${p.newCustomers.current} nuevos`}
        />
      </section>

      <section aria-label="Asistencia" className="mt-3 grid grid-cols-3 gap-3">
        {[
          ['Asistencia', formatPercent(p.current.attendanceRate), 'de quienes ya se marcaron'],
          ['No vinieron', formatPercent(noShowRate), `${p.current.noShow} reservas`],
          ['Canceladas', String(p.current.cancelledSessions), 'clases del estudio'],
        ].map(([l, v, s]) => (
          <div key={l} className="rounded-2xl border border-ink/10 bg-white px-4 py-3">
            <p className="text-xs text-ink/60">{l}</p>
            <p className="font-display text-xl font-black tabular-nums">{v}</p>
            <p className="text-xs text-ink/55">{s}</p>
          </div>
        ))}
      </section>

      <div className="mt-6 grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-4">
          <Card
            title="Clases de hoy"
            action={
              <Link href="/admin/agenda" className="text-sm font-medium underline underline-offset-4">
                Agenda completa
              </Link>
            }
          >
            {todayClasses.length === 0 ? (
              <Empty>No hay clases hoy.</Empty>
            ) : (
              <ul className="divide-y divide-ink/10">
                {todayClasses.map((x) => {
                  const st = stateOf(x, now)
                  const marked = x.attended + x.noShow
                  return (
                    <li key={x.id}>
                      <Link
                        href={`/admin/clases/${x.id}`}
                        className="grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-3 py-3 hover:bg-ink/[0.02]"
                      >
                        <span className="font-display text-lg font-black tabular-nums">
                          {formatTime(x.startsAt, tz)}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{x.title}</span>
                          <span className="mt-1.5 block">
                            <Meter
                              value={x.capacity === 0 ? 0 : x.booked / x.capacity}
                              label={`Ocupación de ${x.title}`}
                            />
                          </span>
                          <span className="mt-1 block text-xs text-ink/60">
                            {x.booked} de {x.capacity} camillas
                            {marked > 0 &&
                              ` · ${x.attended} asistieron${x.noShow ? `, ${x.noShow} no vino` : ''}`}
                          </span>
                        </span>
                        <Badge tone={st.tone}>{st.label}</Badge>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
          </Card>

          <Card title="Ocupación · últimos 14 días">
            <Bars
              caption="Reservas como porcentaje de camillas, por día, últimos 14 días"
              max={1}
              data={d.daily.map((x) => ({
                label: x.date,
                value: x.seats === 0 ? 0 : x.booked / x.seats,
                text: x.seats === 0 ? 'sin clases' : `${x.booked} de ${x.seats} camillas`,
              }))}
            />
          </Card>

          {d.revenue && (
            <Card
              title="Ingresos · últimos 14 días"
              action={
                <Link href="/admin/reportes" className="text-sm font-medium underline underline-offset-4">
                  Reportes
                </Link>
              }
            >
              <Bars
                tone="bg-accent"
                caption="Ingresos por día, últimos 14 días"
                max={Math.max(...d.daily.map((x) => x.cents))}
                data={d.daily.map((x) => ({ label: x.date, value: x.cents, text: formatBob(x.cents) }))}
              />
              {d.revenue.byMethod.length > 0 && (
                <ul className="mt-5 flex flex-wrap gap-2">
                  {d.revenue.byMethod.map((m) => (
                    <li key={m.method} className="rounded-full bg-ink/5 px-3 py-1 text-xs">
                      {METHOD[m.method]} · <strong className="tabular-nums">{formatBob(m.cents)}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card
            title="Requiere atención"
            action={
              attentionCount > 0 ? <Badge tone="bg-accent text-ink">{attentionCount}</Badge> : undefined
            }
          >
            {attentionCount === 0 ? (
              <Empty>Todo al día: nada pendiente por ahora.</Empty>
            ) : (
              <div className="space-y-5">
                {attention.unmarked.length > 0 && (
                  <Group title="Asistencia sin marcar">
                    {attention.unmarked.map((u) => (
                      <Row
                        key={u.sessionId}
                        href={`/admin/clases/${u.sessionId}`}
                        main={`${u.title} · ${short(u.startsAt, tz)} ${formatTime(u.startsAt, tz)}`}
                        side={`${u.pending} por marcar`}
                      />
                    ))}
                  </Group>
                )}
                {attention.lowFill.length > 0 && (
                  <Group title="Poca gente en las próximas 48 h">
                    {attention.lowFill.map((l) => (
                      <Row
                        key={l.sessionId}
                        href={`/admin/clases/${l.sessionId}`}
                        main={`${l.title} · ${short(l.startsAt, tz)} ${formatTime(l.startsAt, tz)}`}
                        side={`${l.booked}/${l.capacity}`}
                      />
                    ))}
                  </Group>
                )}
                {attention.expiring && attention.expiring.length > 0 && (
                  <Group title="Créditos por vencer (7 días)">
                    {attention.expiring.slice(0, 5).map((x) => (
                      <Row
                        key={x.customerId}
                        href={`/admin/clientes/${x.customerId}`}
                        main={x.fullName}
                        side={`${credits(x.credits)} · vence ${rel(x.expiresAt, now)}`}
                      />
                    ))}
                    <More total={attention.expiring.length} />
                  </Group>
                )}
                {attention.dormant && attention.dormant.length > 0 && (
                  <Group title="Con créditos y sin reservar hace 21 días">
                    {attention.dormant.slice(0, 5).map((x) => (
                      <Row
                        key={x.customerId}
                        href={`/admin/clientes/${x.customerId}`}
                        main={x.fullName}
                        side={`${credits(x.credits)} · ${x.lastClassAt ? `última ${short(x.lastClassAt, tz)}` : 'nunca vino'}`}
                      />
                    ))}
                    <More total={attention.dormant.length} />
                  </Group>
                )}
              </div>
            )}
          </Card>

          <Card title="Horarios con más ocupación · 30 días">
            {d.topClasses.length === 0 ? (
              <Empty>Aún no hay clases dadas en este período.</Empty>
            ) : (
              <ol className="space-y-3">
                {d.topClasses.map((t) => (
                  <li key={t.title}>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="truncate font-medium">{t.title}</span>
                      <span className="shrink-0 tabular-nums text-ink/65">
                        {formatPercent(t.occupancy)} · {t.sessions} {t.sessions === 1 ? 'clase' : 'clases'}
                      </span>
                    </div>
                    <div className="mt-1.5">
                      <Meter value={t.occupancy ?? 0} label={`Ocupación de ${t.title}`} tone="bg-accent" />
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Card>

          <Card title="Actividad reciente">
            {d.recent.length === 0 ? (
              <Empty>Todavía no hay movimientos.</Empty>
            ) : (
              <ul className="space-y-3">
                {d.recent.map((r) => (
                  <li
                    key={`${r.kind}-${r.at.toISOString()}-${r.customer}-${r.detail}`}
                    className="flex gap-3 text-sm"
                  >
                    <span
                      aria-hidden="true"
                      className={`mt-1.5 size-2 shrink-0 rounded-full ${r.kind === 'payment' ? 'bg-accent' : 'bg-brand'}`}
                    />
                    <span className="min-w-0">
                      <span className="block truncate">
                        <strong>{r.customer}</strong>{' '}
                        {r.kind === 'payment' ? 'pagó' : (VERB[r.status ?? ''] ?? 'reservó')}
                      </span>
                      <span className="block truncate text-xs text-ink/60">
                        {r.detail} · {short(r.at, tz)} {formatTime(r.at, tz)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  )
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-xs font-bold uppercase tracking-wide text-ink/55">{title}</h3>
      <ul className="mt-2 divide-y divide-ink/10">{children}</ul>
    </div>
  )
}

function Row({ href, main, side }: { href: string; main: string; side: string }) {
  return (
    <li>
      <Link href={href} className="flex items-center justify-between gap-3 py-2 text-sm hover:bg-ink/[0.02]">
        <span className="min-w-0 truncate font-medium">{main}</span>
        <span className="shrink-0 text-xs tabular-nums text-ink/65">{side}</span>
      </Link>
    </li>
  )
}

function More({ total }: { total: number }) {
  return total > 5 ? (
    <li className="py-2 text-xs text-ink/55">y {total - 5} más… búscalos en Clientes</li>
  ) : null
}
