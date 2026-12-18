import { getBookingsOf, getCreditStatement, getCustomerSummary, listPayments } from '@pilates/api'
import { can } from '@pilates/domain'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { formatBob, formatDay, formatTime } from '@/lib/format'
import { container, currentActor } from '@/lib/server'
import { btn, input, Notice } from '@/lib/ui'
import { adjustCreditsAction } from '../../../actions'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Cliente' }

const STATUS: Record<string, string> = {
  held: 'Pendiente',
  confirmed: 'Confirmada',
  attended: 'Asistió',
  no_show: 'No vino',
  cancelled: 'Cancelada',
  expired: 'Vencida',
}
const KIND: Record<string, string> = {
  purchase: 'Compra',
  use: 'Uso',
  refund: 'Devolución',
  expiry: 'Vencimiento',
  adjustment: 'Ajuste',
}
const METHOD: Record<string, string> = { cash: 'Efectivo', transfer: 'Transferencia', qr: 'QR' }

export default async function Cliente({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ ok?: string; e?: string }>
}) {
  const { id } = await params
  const { ok, e } = await searchParams
  const actor = await currentActor()
  if (!actor) redirect('/ingresar')
  if (!can(actor.role, 'customer:manage')) redirect(actor.role === 'customer' ? '/mis-reservas' : '/admin')
  const app = await container()
  const deps = { sql: app.sql, clock: app.clock }
  const { timezone } = app.studio.config
  const customer = await getCustomerSummary(deps, actor, id)
  if (!customer) notFound()
  const [statement, bookings, payments] = await Promise.all([
    getCreditStatement(deps, actor, id),
    getBookingsOf(deps, actor, id),
    listPayments(deps, actor, id, 10),
  ])
  const canAdjust = can(actor.role, 'credits:adjust')
  const when = new Intl.DateTimeFormat('es-BO', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: timezone,
  })
  const lbl = 'block text-sm font-medium'

  return (
    <>
      <Link href="/admin/clientes" className="text-sm text-brand">
        ← Clientes
      </Link>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-brand">{customer.fullName}</h1>
      <p className="mt-1 text-ink/70">
        {customer.email ?? 'sin correo'} · {customer.phone}
      </p>
      <div className="mt-6">
        <Notice error={e} ok={ok} />
      </div>

      <div className="flex flex-wrap items-center gap-4 rounded-xl border border-ink/10 bg-white p-4">
        <p>
          Créditos disponibles: <strong className="text-xl tabular-nums">{customer.credits}</strong>
        </p>
        {can(actor.role, 'payment:confirm') && (
          <Link href={`/admin/cobros?c=${customer.customerId}`} className="text-sm text-brand underline">
            Cobrar un paquete
          </Link>
        )}
      </div>

      {statement.lots.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm text-ink/70">
          {statement.lots.map((l) => (
            <li key={l.lotId}>
              {l.available} {l.available === 1 ? 'crédito' : 'créditos'} ·{' '}
              {l.expired ? <span className="text-red-700">vencido el </span> : 'vence el '}
              {formatDay(l.expiresAt, timezone)}
            </li>
          ))}
        </ul>
      )}

      {canAdjust && (
        <form
          action={adjustCreditsAction}
          className="mt-8 grid max-w-xl gap-3 rounded-xl border border-ink/10 bg-white p-4 sm:grid-cols-2"
        >
          <h2 className="font-semibold sm:col-span-2">Ajustar créditos a mano</h2>
          <input type="hidden" name="customerId" value={customer.customerId} />
          <input type="hidden" name="idempotencyKey" value={crypto.randomUUID()} />
          <div>
            <label htmlFor="direction" className={lbl}>
              Acción
            </label>
            <select id="direction" name="direction" className={input}>
              <option value="add">Dar créditos</option>
              <option value="remove">Quitar créditos</option>
            </select>
          </div>
          <div>
            <label htmlFor="amount" className={lbl}>
              Cantidad
            </label>
            <input
              id="amount"
              name="amount"
              type="number"
              required
              min={1}
              max={200}
              defaultValue={1}
              className={input}
            />
          </div>
          <div>
            <label htmlFor="validityDays" className={lbl}>
              Vigencia en días (al dar)
            </label>
            <input
              id="validityDays"
              name="validityDays"
              type="number"
              min={1}
              max={3650}
              defaultValue={30}
              className={input}
            />
          </div>
          <div>
            <label htmlFor="reason" className={lbl}>
              Motivo (queda registrado)
            </label>
            <input id="reason" name="reason" required minLength={3} maxLength={200} className={input} />
          </div>
          <button type="submit" className={`sm:col-span-2 ${btn}`}>
            Guardar ajuste
          </button>
        </form>
      )}

      <h2 className="mt-10 text-xl font-semibold">Reservas</h2>
      {bookings.length === 0 ? (
        <p className="mt-3 text-ink/60">Sin reservas.</p>
      ) : (
        <ul className="mt-3 divide-y divide-ink/10 rounded-xl border border-ink/10 bg-white">
          {bookings.slice(0, 15).map((b) => (
            <li key={b.bookingId} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
              <span>
                {formatDay(b.startsAt, timezone)} {formatTime(b.startsAt, timezone)} · {b.title} ·{' '}
                {b.resourceLabel}
              </span>
              <span className="text-ink/60">
                {b.sessionStatus === 'cancelled' ? 'Clase cancelada' : (STATUS[b.status] ?? b.status)}
              </span>
            </li>
          ))}
        </ul>
      )}

      <h2 className="mt-10 text-xl font-semibold">Pagos</h2>
      {payments.length === 0 ? (
        <p className="mt-3 text-ink/60">Sin pagos.</p>
      ) : (
        <ul className="mt-3 divide-y divide-ink/10 rounded-xl border border-ink/10 bg-white">
          {payments.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
              <span className={p.voided ? 'text-ink/40 line-through' : ''}>
                {p.packageName} · {formatBob(p.amountCents)} · {METHOD[p.method]}
              </span>
              <span className="text-ink/60">{when.format(p.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}

      <h2 className="mt-10 text-xl font-semibold">Movimientos de créditos</h2>
      {statement.entries.length === 0 ? (
        <p className="mt-3 text-ink/60">Sin movimientos.</p>
      ) : (
        <ul className="mt-3 divide-y divide-ink/10 rounded-xl border border-ink/10 bg-white">
          {statement.entries.map((m, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: lista de solo lectura sin ids propios
            <li key={i} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
              <span>
                <strong className="tabular-nums">{m.credits > 0 ? `+${m.credits}` : m.credits}</strong>{' '}
                {KIND[m.kind] ?? m.kind}
                {m.reason ? ` · ${m.reason}` : ''}
                {m.by ? ` · ${m.by}` : ''}
              </span>
              <span className="text-ink/60">{when.format(m.occurredAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
