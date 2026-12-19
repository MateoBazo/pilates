import Link from 'next/link'
import { AuthShell, Field } from '@/components/auth-shell'
import { PasswordField } from '@/components/password-field'
import { SubmitButton } from '@/components/submit-button'
import { safeNext, withNext } from '@/lib/next-path'
import { authBtn, authLink, Notice } from '@/lib/ui'
import { loginAction } from '../actions'

export const metadata = { title: 'Ingresar' }

export default async function Ingresar({
  searchParams,
}: {
  searchParams: Promise<{ e?: string; ok?: string; next?: string }>
}) {
  const { e, ok, next: rawNext } = await searchParams
  const next = safeNext(rawNext)
  return (
    <AuthShell
      title="Ingresar"
      intro="Qué bueno verte de nuevo. Entra para reservar tu camilla."
      context={next ? 'Ingresa para continuar con tu reserva: te llevamos de vuelta a la clase.' : undefined}
      footer={
        <>
          ¿Primera vez?{' '}
          <Link href={withNext('/registro', next)} className={authLink}>
            Crea tu cuenta
          </Link>
        </>
      }
    >
      <Notice error={e} ok={ok} />
      <form action={loginAction} className="space-y-4">
        {next && <input type="hidden" name="next" value={next} />}
        <Field
          id="email"
          name="email"
          label="Correo electrónico"
          type="email"
          required
          autoComplete="username"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="tucorreo@ejemplo.com"
        />
        <PasswordField
          id="password"
          name="password"
          label="Contraseña"
          autoComplete="current-password"
          maxLength={1024}
          aside={
            <Link
              href="/recuperar"
              className="text-sm text-ink/70 underline underline-offset-4 hover:text-ink"
            >
              Olvidé mi contraseña
            </Link>
          }
        />
        <SubmitButton pending="Ingresando…" className={`${authBtn} mt-2`}>
          Ingresar
        </SubmitButton>
      </form>
    </AuthShell>
  )
}
