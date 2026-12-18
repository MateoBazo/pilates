import Link from 'next/link'
import { btn, input, Notice } from '@/lib/ui'
import { resetPasswordAction } from '../../actions'

export const metadata = { title: 'Nueva contraseña' }

export default async function RecuperarCodigo({
  searchParams,
}: {
  searchParams: Promise<{ email?: string; e?: string }>
}) {
  const { email = '', e } = await searchParams
  const label = 'block text-sm font-medium'
  return (
    <div className="mx-auto max-w-md">
      <h1 className="text-3xl font-semibold tracking-tight text-brand">Nueva contraseña</h1>
      <p className="mt-2 text-ink/70">
        Si <strong className="break-all">{email}</strong> tiene una cuenta, te enviamos un código de 8
        dígitos. Vale 10 minutos.
      </p>
      <div className="mt-6">
        <Notice error={e} />
      </div>
      <form action={resetPasswordAction} className="space-y-4">
        <input type="hidden" name="email" value={email} />
        <div>
          <label className={label} htmlFor="code">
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
        </div>
        <div>
          <label className={label} htmlFor="password">
            Contraseña nueva
          </label>
          <input
            id="password"
            name="password"
            type="password"
            required
            minLength={10}
            maxLength={128}
            autoComplete="new-password"
            aria-describedby="pw-hint"
            className={input}
          />
          <p id="pw-hint" className="mt-1 text-xs text-ink/60">
            Mínimo 10 caracteres. Al cambiarla se cierran las sesiones abiertas en otros dispositivos.
          </p>
        </div>
        <div>
          <label className={label} htmlFor="password2">
            Repite la contraseña
          </label>
          <input
            id="password2"
            name="password2"
            type="password"
            required
            minLength={10}
            maxLength={128}
            autoComplete="new-password"
            className={input}
          />
        </div>
        <button type="submit" className={`${btn} w-full`}>
          Guardar y entrar
        </button>
      </form>
      <p className="mt-6 text-sm text-ink/60">
        ¿No llegó? Revisa spam o{' '}
        <Link href="/recuperar" className="font-medium text-brand underline">
          pide uno nuevo
        </Link>
        .
      </p>
    </div>
  )
}
