import Link from 'next/link'
import { AuthShell, Field } from '@/components/auth-shell'
import { SubmitButton } from '@/components/submit-button'
import { safeNext, withNext } from '@/lib/next-path'
import { authBtn, authLink, Notice } from '@/lib/ui'
import { verifyEmailAction } from '../actions'

export const metadata = { title: 'Confirma tu correo' }

export default async function Verificar({
  searchParams,
}: {
  searchParams: Promise<{ email?: string; e?: string; next?: string }>
}) {
  const { email = '', e, next: rawNext } = await searchParams
  const next = safeNext(rawNext)
  return (
    <AuthShell
      title="Confirma tu correo"
      intro={
        <>
          Si <strong className="break-all">{email}</strong> es correcto, te enviamos un código de 8 dígitos.
          Vale 10 minutos. Tu cuenta se crea al ingresarlo.
        </>
      }
      footer={
        <>
          ¿No llegó? Revisa spam o{' '}
          <Link href={withNext('/registro', next)} className={authLink}>
            vuelve a registrarte
          </Link>
        </>
      }
    >
      <Notice error={e} />
      <form action={verifyEmailAction} className="space-y-4">
        <input type="hidden" name="email" value={email} />
        {next && <input type="hidden" name="next" value={next} />}
        <Field
          id="code"
          label="Código"
          required
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 ]{8,10}"
          maxLength={10}
          className="text-center text-2xl tracking-[0.3em] tabular-nums"
        />
        <SubmitButton pending="Verificando…" className={`${authBtn} mt-2`}>
          Crear mi cuenta
        </SubmitButton>
      </form>
    </AuthShell>
  )
}
