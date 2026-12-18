import Link from 'next/link'
import { btn, input, Notice } from '@/lib/ui'
import { registerAction } from '../actions'

export const metadata = { title: 'Crear cuenta' }

export default async function Registro({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { e } = await searchParams
  const label = 'block text-sm font-medium'
  return (
    <div className="mx-auto max-w-md">
      <h1 className="text-3xl font-semibold tracking-tight text-brand">Crear mi cuenta</h1>
      <p className="mt-2 text-ink/70">
        Te enviaremos un código para confirmar tu correo. La cuenta se crea al ingresarlo.
      </p>
      <div className="mt-6">
        <Notice error={e} />
      </div>
      <form action={registerAction} className="space-y-4">
        <div>
          <label className={label} htmlFor="fullName">
            Nombre completo
          </label>
          <input
            id="fullName"
            name="fullName"
            required
            minLength={2}
            maxLength={120}
            autoComplete="name"
            className={input}
          />
        </div>
        <div>
          <label className={label} htmlFor="email">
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
        </div>
        <div>
          <label className={label} htmlFor="phone">
            Celular
          </label>
          <input
            id="phone"
            name="phone"
            type="tel"
            required
            autoComplete="tel"
            inputMode="tel"
            className={input}
          />
        </div>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" name="consent" required className="mt-1 size-5" />
          <span>
            Acepto que el estudio guarde y use mis datos para gestionar mis reservas y contactarme sobre
            ellas.
          </span>
        </label>
        <button type="submit" className={`${btn} w-full`}>
          Enviarme el código
        </button>
      </form>
      <p className="mt-6 text-sm text-ink/60">
        ¿Ya tienes cuenta?{' '}
        <Link href="/ingresar" className="font-medium text-brand underline">
          Ingresa
        </Link>
        .
      </p>
    </div>
  )
}
