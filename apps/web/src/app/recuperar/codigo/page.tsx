import Link from 'next/link'
import { AuthShell, Field } from '@/components/auth-shell'
import { PasswordField } from '@/components/password-field'
import { SubmitButton } from '@/components/submit-button'
import { authBtn, authLink, Notice } from '@/lib/ui'
import { resetPasswordAction } from '../../actions'

export const metadata = { title: 'Nueva contraseña' }

export default async function RecuperarCodigo({
  searchParams,
}: {
  searchParams: Promise<{ email?: string; e?: string }>
}) {
  const { email = '', e } = await searchParams
  return (
    <AuthShell
      title="Nueva contraseña"
      intro={
        <>
          Si <strong className="break-all">{email}</strong> tiene una cuenta, te enviamos un código de 8
          dígitos. Vale 10 minutos.
        </>
      }
      footer={
        <>
          ¿No llegó? Revisa spam o{' '}
          <Link href="/recuperar" className={authLink}>
            pide uno nuevo
          </Link>
        </>
      }
    >
      <Notice error={e} />
      <form action={resetPasswordAction} className="space-y-4">
        <input type="hidden" name="email" value={email} />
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
        <PasswordField
          id="password"
          name="password"
          label="Contraseña nueva"
          autoComplete="new-password"
          minLength={10}
          hint="Mínimo 10 caracteres. Al cambiarla se cierran las sesiones abiertas en otros dispositivos."
        />
        <PasswordField
          id="password2"
          name="password2"
          label="Repite la contraseña"
          autoComplete="new-password"
          minLength={10}
        />
        <SubmitButton pending="Guardando…" className={`${authBtn} mt-2`}>
          Guardar y entrar
        </SubmitButton>
      </form>
    </AuthShell>
  )
}
