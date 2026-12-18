import { getCustomerSummary, listPayments } from '@pilates/api'
import { can } from '@pilates/domain'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { formatBob } from '@/lib/format'
import { container, currentActor } from '@/lib/server'
import { btn, input, Notice } from '@/lib/ui'
import { chargeAction, searchCustomerAction, voidPaymentAction } from '../../actions'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Cobros' }

const METHODS = { cash: 'Efectivo', transfer: 'Transferencia', qr: 'QR' } as const

export default async function Cobros({
  searchParams,
}: {
  searchParams: Promise<{ c?: string; ok?: string; e?: string }>
}) {
  const { c: customerId, ok, e } = await searchParams
  const actor = await currentActor()
  if (!actor) redirect('/ingresar')
  if (!can(actor.role, 'payment:confirm')) redirect(actor.role === 'customer' ? '/mis-reservas' : '/admin')
  const app = await container()
  const { timezone } = app.studio.config
  const deps = { sql: app.sql, clock: app.clock }
  const customer = customerId ? await getCustomerSummary(deps, actor, customerId) : null
  const payments = customer ? await listPayments(deps, actor, customer.customerId) : []
  const packages = app.studio.config.packages.filter((p) => p.active !== false)
  const canVoid = can(actor.role, 'credits:adjust')
  const when = new Intl.DateTimeFormat('es-BO', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: timezone,
  })

  return (
    <>
      <Link href="/admin" className="text-sm text-brand">
        ← Panel
      </Link>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-brand">Cobros</h1>
      <p className="mt-2 text-ink/70">
        Registra un pago recibido (efectivo, transferencia o QR) y se acreditan los créditos.
      </p>
      <div className="mt-6">
        <Notice error={e} ok={ok} />
      </div>

      <form action={searchCustomerAction} className="flex max-w-xl items-end gap-3">
        <div className="flex-1">
          <label htmlFor="email" className="block text-sm font-medium">
            Correo del cliente
          </label>
          <input id="email" name="email" type="email" required maxLength={254} className={`mt-1 ${input}`} />
        </div>
        <button type="submit" className={btn}>
          Buscar
        </button>
      </form>

      {customerId && !customer && !e && <p className="mt-6 text-ink/60">No encontramos a ese cliente.</p>}

      {customer && (
        <section className="mt-8">
          <div className="rounded-xl border border-ink/10 bg-white p-4">
            <p className="text-lg font-semibold">{customer.fullName}</p>
            <p className="text-sm text-ink/70">
              {customer.email} · {customer.phone}
            </p>
            <p className="mt-2 text-sm">
              Créditos disponibles: <strong className="tabular-nums">{customer.credits}</strong>
            </p>
          </div>

          <h2 className="mt-8 text-xl font-semibold">Cobrar un paquete</h2>
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {packages.map((p) => (
              <li key={p.id} className="rounded-xl border border-ink/10 bg-white p-4">
                <form action={chargeAction}>
                  <input type="hidden" name="customerId" value={customer.customerId} />
                  <input type="hidden" name="packageId" value={p.id} />
                  <input type="hidden" name="idempotencyKey" value={crypto.randomUUID()} />
                  <p className="font-medium">{p.name}</p>
                  <p className="text-sm text-ink/70">
                    {p.credits} {p.credits === 1 ? 'crédito' : 'créditos'} · {p.validityDays} días
                  </p>
                  <label htmlFor={`m-${p.id}`} className="mt-3 block text-sm font-medium">
                    Cómo pagó
                  </label>
                  <select id={`m-${p.id}`} name="method" className={`mt-1 ${input}`}>
                    {Object.entries(METHODS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <label htmlFor={`r-${p.id}`} className="mt-3 block text-sm font-medium">
                    Referencia (opcional)
                  </label>
                  <input
                    id={`r-${p.id}`}
                    name="reference"
                    maxLength={120}
                    placeholder="N.º de transferencia o comprobante"
                    className={`mt-1 ${input}`}
                  />
                  <button type="submit" className={`mt-4 w-full ${btn}`}>
                    Cobrar {formatBob(p.priceCents)}
                  </button>
                </form>
              </li>
            ))}
          </ul>

          <h2 className="mt-10 text-xl font-semibold">Pagos registrados</h2>
          {payments.length === 0 ? (
            <p className="mt-3 text-ink/60">Todavía no hay pagos de este cliente.</p>
          ) : (
            <ul className="mt-3 divide-y divide-ink/10 rounded-xl border border-ink/10 bg-white">
              {payments.map((p) => (
                <li key={p.id} className="px-4 py-3 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className={p.voided ? 'text-ink/40 line-through' : ''}>
                      <strong>{p.packageName}</strong> · {formatBob(p.amountCents)} · {METHODS[p.method]}
                      {p.reference ? ` · ${p.reference}` : ''}
                    </span>
                    <span className="shrink-0 text-ink/60">
                      {p.voided ? 'Anulado · ' : ''}
                      {when.format(p.createdAt)}
                    </span>
                  </div>
                  {canVoid && !p.voided && (
                    <form action={voidPaymentAction} className="mt-2 flex items-end gap-2">
                      <input type="hidden" name="customerId" value={customer.customerId} />
                      <input type="hidden" name="paymentId" value={p.id} />
                      <input
                        name="reason"
                        required
                        minLength={3}
                        maxLength={200}
                        aria-label="Motivo de la anulación"
                        placeholder="Motivo de la anulación"
                        className="min-h-9 flex-1 rounded-lg border border-red-300 bg-white px-3 text-sm"
                      />
                      <button
                        type="submit"
                        className="min-h-9 rounded-lg border border-red-300 px-3 text-sm text-red-800"
                      >
                        Anular
                      </button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  )
}
