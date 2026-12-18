import Link from 'next/link'
import { btn, input, Notice } from '@/lib/ui'
import { verifyCodeAction } from '../../actions'

export const metadata = { title: 'Ingresa tu código' }

export default async function Codigo({
  searchParams,
}: {
  searchParams: Promise<{ email?: string; e?: string; r?: string }>
}) {
  const { email = '', e, r } = await searchParams
  const isRegister = r === '1'
  return (
    <div className="mx-auto max-w-md">
      <h1 className="text-3xl font-semibold tracking-tight text-brand">
        {isRegister ? 'Confirma tu correo' : 'Ingresa tu código'}
      </h1>
      <p className="mt-2 text-ink/70">
        Si <strong className="break-all">{email}</strong> es correcto, te enviamos un código de 8 dígitos.
        Vale 10 minutos.
      </p>
      <div className="mt-6">
        <Notice error={e} />
      </div>
      <form action={verifyCodeAction} className="space-y-4">
        <input type="hidden" name="email" value={email} />
        {isRegister && <input type="hidden" name="r" value="1" />}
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
          {isRegister ? 'Crear mi cuenta' : 'Ingresar'}
        </button>
      </form>
      <p className="mt-6 text-sm text-ink/60">
        ¿No llegó? Revisa spam o{' '}
        <Link href={isRegister ? '/registro' : '/ingresar'} className="font-medium text-brand underline">
          pide uno nuevo
        </Link>
        .
      </p>
    </div>
  )
}
