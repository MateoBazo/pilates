import Link from 'next/link'
import { btn, input, Notice } from '@/lib/ui'
import { loginAction } from '../actions'

export const metadata = { title: 'Ingresar' }

export default async function Ingresar({
  searchParams,
}: {
  searchParams: Promise<{ e?: string; ok?: string }>
}) {
  const { e, ok } = await searchParams
  const label = 'block text-sm font-medium'
  return (
    <div className="mx-auto max-w-md">
      <h1 className="text-3xl font-semibold tracking-tight text-brand">Ingresar</h1>
      <div className="mt-6">
        <Notice error={e} ok={ok} />
      </div>
      <form action={loginAction} className="space-y-4">
        <div>
          <label className={label} htmlFor="email">
            Correo electrónico
          </label>
          <input
            id="email"
            name="email"
            type="email"
            required
            autoComplete="username"
            inputMode="email"
            className={input}
          />
        </div>
        <div>
          <label className={label} htmlFor="password">
            Contraseña
          </label>
          <input
            id="password"
            name="password"
            type="password"
            required
            maxLength={1024}
            autoComplete="current-password"
            className={input}
          />
        </div>
        <button type="submit" className={`${btn} w-full`}>
          Ingresar
        </button>
      </form>
      <p className="mt-6 text-sm text-ink/60">
        <Link href="/recuperar" className="font-medium text-brand underline">
          Olvidé mi contraseña
        </Link>
        {' · '}
        ¿Primera vez?{' '}
        <Link href="/registro" className="font-medium text-brand underline">
          Crea tu cuenta
        </Link>
      </p>
    </div>
  )
}
