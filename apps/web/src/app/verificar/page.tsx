import Link from 'next/link'
import { btn, input, Notice } from '@/lib/ui'
import { verifyEmailAction } from '../actions'

export const metadata = { title: 'Confirma tu correo' }

export default async function Verificar({
  searchParams,
}: {
  searchParams: Promise<{ email?: string; e?: string }>
}) {
  const { email = '', e } = await searchParams
  return (
    <div className="mx-auto max-w-md">
      <h1 className="text-3xl font-semibold tracking-tight text-brand">Confirma tu correo</h1>
      <p className="mt-2 text-ink/70">
        Si <strong className="break-all">{email}</strong> es correcto, te enviamos un código de 8 dígitos.
        Vale 10 minutos. Tu cuenta se crea al ingresarlo.
      </p>
      <div className="mt-6">
        <Notice error={e} />
      </div>
      <form action={verifyEmailAction} className="space-y-4">
        <input type="hidden" name="email" value={email} />
        <label className="block text-sm font-medium" htmlFor="code">
          Código
        </label>
        <input
          id="code"
          name="code"
          required
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 ]{8,10}"
          maxLength={10}
          className={`${input} text-center text-2xl tracking-[0.3em] tabular-nums`}
        />
        <button type="submit" className={`${btn} w-full`}>
          Crear mi cuenta
        </button>
      </form>
      <p className="mt-6 text-sm text-ink/60">
        ¿No llegó? Revisa spam o{' '}
        <Link href="/registro" className="font-medium text-brand underline">
          vuelve a registrarte
        </Link>
        .
      </p>
    </div>
  )
}
