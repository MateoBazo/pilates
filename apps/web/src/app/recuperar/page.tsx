import Link from 'next/link'
import { AuthShell, Field } from '@/components/auth-shell'
import { SubmitButton } from '@/components/submit-button'
import { authBtn, authLink, Notice } from '@/lib/ui'
import { requestResetAction } from '../actions'

export const metadata = { title: 'Recuperar contraseña' }

export default async function Recuperar({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { e } = await searchParams
  return (
    <AuthShell
      title="Crear o recuperar mi contraseña"
      intro="Te enviamos un código a tu correo para que definas una contraseña nueva. También sirve si tu cuenta la creó el estudio y aún no tiene contraseña."
      footer={
        <Link href="/ingresar" className={authLink}>
          Volver a ingresar
        </Link>
      }
    >
      <Notice error={e} />
      <form action={requestResetAction} className="space-y-4">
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
        <SubmitButton pending="Enviando…" className={`${authBtn} mt-2`}>
          Enviarme el código
        </SubmitButton>
      </form>
    </AuthShell>
  )
}
