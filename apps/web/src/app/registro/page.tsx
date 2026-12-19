import Link from 'next/link'
import { AuthShell, Field } from '@/components/auth-shell'
import { PasswordField } from '@/components/password-field'
import { SubmitButton } from '@/components/submit-button'
import { safeNext, withNext } from '@/lib/next-path'
import { authBtn, authLink, Notice } from '@/lib/ui'
import { registerAction } from '../actions'

export const metadata = { title: 'Crear cuenta' }

export default async function Registro({
  searchParams,
}: {
  searchParams: Promise<{ e?: string; next?: string }>
}) {
  const { e, next: rawNext } = await searchParams
  const next = safeNext(rawNext)
  return (
    <AuthShell
      title="Crear mi cuenta"
      intro="Elige tu contraseña. Después te enviamos un código para confirmar tu correo: la cuenta se crea al ingresarlo."
      context={next ? 'Crea tu cuenta para reservar esta clase: al terminar vuelves a ella.' : undefined}
      footer={
        <>
          ¿Ya tienes cuenta?{' '}
          <Link href={withNext('/ingresar', next)} className={authLink}>
            Ingresa
          </Link>
        </>
      }
    >
      <Notice error={e} />
      <form action={registerAction} className="space-y-4">
        {next && <input type="hidden" name="next" value={next} />}
        <Field
          id="fullName"
          label="Nombre completo"
          required
          minLength={2}
          maxLength={120}
          autoComplete="name"
        />
        <Field
          id="email"
          label="Correo electrónico"
          type="email"
          required
          autoComplete="username"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="tucorreo@ejemplo.com"
        />
        <Field id="phone" label="Celular" type="tel" required autoComplete="tel" inputMode="tel" />
        <PasswordField
          id="password"
          name="password"
          label="Contraseña"
          autoComplete="new-password"
          minLength={10}
          hint="Mínimo 10 caracteres. Una frase larga es mejor que una clave rara. Puedes usar espacios."
        />
        <PasswordField
          id="password2"
          name="password2"
          label="Repite la contraseña"
          autoComplete="new-password"
          minLength={10}
        />
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" name="consent" required className="mt-0.5 size-5 accent-brand" />
          <span>
            Acepto que el estudio guarde y use mis datos para gestionar mis reservas y contactarme sobre
            ellas.
          </span>
        </label>
        <SubmitButton pending="Enviando…" className={`${authBtn} mt-2`}>
          Continuar
        </SubmitButton>
      </form>
    </AuthShell>
  )
}
