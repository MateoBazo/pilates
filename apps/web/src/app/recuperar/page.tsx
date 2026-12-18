import Link from 'next/link'
import { btn, input, Notice } from '@/lib/ui'
import { requestResetAction } from '../actions'

export const metadata = { title: 'Recuperar contraseña' }

export default async function Recuperar({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { e } = await searchParams
  return (
    <div className="mx-auto max-w-md">
      <h1 className="text-3xl font-semibold tracking-tight text-brand">Crear o recuperar mi contraseña</h1>
      <p className="mt-2 text-ink/70">
        Te enviamos un código a tu correo para que definas una contraseña nueva. También sirve si tu cuenta la
        creó el estudio y aún no tiene contraseña.
      </p>
      <div className="mt-6">
        <Notice error={e} />
      </div>
      <form action={requestResetAction} className="space-y-4">
        <label className="block text-sm font-medium" htmlFor="email">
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
        <button type="submit" className={`${btn} w-full`}>
          Enviarme el código
        </button>
      </form>
      <p className="mt-6 text-sm text-ink/60">
        <Link href="/ingresar" className="font-medium text-brand underline">
          Volver a ingresar
        </Link>
      </p>
    </div>
  )
}
