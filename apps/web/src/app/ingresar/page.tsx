import Link from 'next/link'
import { btn, input, Notice } from '@/lib/ui'
import { requestCodeAction } from '../actions'

export const metadata = { title: 'Ingresar' }

export default async function Ingresar({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { e } = await searchParams
  return (
    <div className="mx-auto max-w-md">
      <h1 className="text-3xl font-semibold tracking-tight text-brand">Ingresar</h1>
      <p className="mt-2 text-ink/70">Sin contraseña: te enviamos un código a tu correo.</p>
      <div className="mt-6">
        <Notice error={e} />
      </div>
      <form action={requestCodeAction} className="space-y-4">
        <label className="block text-sm font-medium" htmlFor="email">
          Correo electrónico
        </label>
        <input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="email"
          inputMode="email"
          className={input}
        />
        <button type="submit" className={`${btn} w-full`}>
          Enviarme el código
        </button>
      </form>
      <p className="mt-6 text-sm text-ink/60">
        ¿Primera vez?{' '}
        <Link href="/registro" className="font-medium text-brand underline">
          Crea tu cuenta
        </Link>
        .
      </p>
    </div>
  )
}
