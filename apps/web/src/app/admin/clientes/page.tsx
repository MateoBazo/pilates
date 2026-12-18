import { searchCustomers } from '@pilates/api'
import { can } from '@pilates/domain'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { container, currentActor } from '@/lib/server'
import { btn, input } from '@/lib/ui'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Clientes' }

export default async function Clientes({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = '' } = await searchParams
  const actor = await currentActor()
  if (!actor) redirect('/ingresar')
  if (!can(actor.role, 'customer:manage')) redirect(actor.role === 'customer' ? '/mis-reservas' : '/admin')
  const app = await container()
  const customers = await searchCustomers({ sql: app.sql }, actor, q)

  return (
    <>
      <Link href="/admin" className="text-sm text-brand">
        ← Panel
      </Link>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-brand">Clientes</h1>
      <form method="get" className="mt-6 flex max-w-xl items-end gap-3">
        <div className="flex-1">
          <label htmlFor="q" className="block text-sm font-medium">
            Buscar por nombre, correo o celular
          </label>
          <input id="q" name="q" defaultValue={q} maxLength={100} className={`mt-1 ${input}`} />
        </div>
        <button type="submit" className={btn}>
          Buscar
        </button>
      </form>
      <p className="mt-6 text-sm text-ink/60">
        {q.trim() === '' ? 'Los clientes más recientes:' : `Resultados para «${q.trim()}»:`}
      </p>
      {customers.length === 0 ? (
        <p className="mt-3 text-ink/60">No encontramos clientes.</p>
      ) : (
        <ul className="mt-3 divide-y divide-ink/10 rounded-xl border border-ink/10 bg-white">
          {customers.map((c) => (
            <li key={c.customerId}>
              <Link
                href={`/admin/clientes/${c.customerId}`}
                className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-brand/5"
              >
                <span className="font-medium">{c.fullName}</span>
                <span className="text-ink/60">
                  {c.email ?? 'sin correo'} · {c.phone}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
