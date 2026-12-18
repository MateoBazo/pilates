'use client'

import Link from 'next/link'
import { useActionState } from 'react'
import { btn, input } from '@/lib/ui'
import { type CustomerSearchState, searchCustomersAction } from '../../actions'

export function CustomerSearch({ initial }: { initial: CustomerSearchState }) {
  const [state, action, pending] = useActionState(searchCustomersAction, initial)
  const searched = state.q.trim() !== ''

  return (
    <>
      <form action={action} className="mt-6 flex max-w-xl items-end gap-3">
        <div className="flex-1">
          <label htmlFor="q" className="block text-sm font-medium">
            Buscar por nombre, correo o celular
          </label>
          <input
            id="q"
            name="q"
            defaultValue={state.q}
            maxLength={100}
            autoComplete="off"
            className={`mt-1 ${input}`}
          />
        </div>
        <button type="submit" disabled={pending} className={btn}>
          Buscar
        </button>
      </form>
      {state.error && (
        <p
          role="alert"
          className="mt-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900"
        >
          {state.error}
        </p>
      )}
      <p className="mt-6 text-sm text-ink/60">
        {searched ? `Resultados para «${state.q.trim()}»:` : 'Los clientes más recientes:'}
      </p>
      {state.items.length === 0 ? (
        <p className="mt-3 text-ink/60">No encontramos clientes.</p>
      ) : (
        <ul className="mt-3 divide-y divide-ink/10 rounded-xl border border-ink/10 bg-white">
          {state.items.map((c) => (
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
