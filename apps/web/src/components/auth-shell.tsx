import images from '@studio/images'
import Image from 'next/image'
import type { ReactNode } from 'react'
import { container } from '@/lib/server'
import { authInput, authLabel } from '@/lib/ui'
import { Bolt } from './bolt'

/** Campo de texto de las pantallas de acceso: etiqueta arriba, campo alto y cómodo para el dedo. */
export function Field({
  id,
  label,
  hint,
  className = '',
  ...input
}: { id: string; label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const hintId = hint ? `${id}-hint` : undefined
  return (
    <div>
      <label className={authLabel} htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        name={input.name ?? id}
        aria-describedby={hintId}
        className={`${authInput} ${className}`}
        {...input}
      />
      {hint && (
        <p id={hintId} className="mt-1.5 text-xs text-ink/65">
          {hint}
        </p>
      )}
    </div>
  )
}

/**
 * Marco de las pantallas de acceso: en escritorio, un panel con la foto y la marca del estudio a la izquierda y
 * el formulario a la derecha; en el celular, solo el formulario. Sencillo, sin ventanas emergentes: el acceso
 * tiene su propia página (con código por correo, recuperación y errores que explicar).
 */
export async function AuthShell({
  title,
  intro,
  context,
  children,
  footer,
}: {
  title: string
  intro?: ReactNode
  /** Aviso de por qué se pide ingresar (p. ej. «para continuar con tu reserva»). */
  context?: string | undefined
  children: ReactNode
  footer?: ReactNode
}) {
  const { studio } = await container()
  const { name, policies } = studio.config
  const { landing } = studio.content as { landing?: { tagline?: string } }
  const perks = [
    'Elige tu camilla en el plano de la sala',
    `Cancela hasta ${policies.freeCancelHoursBefore} h antes y recupera tu crédito`,
    'Tus clases y créditos, siempre a mano',
  ]
  return (
    <div className="grid min-h-[calc(100svh-3.5rem)] lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="on-dark relative isolate hidden overflow-hidden bg-brand text-white lg:flex lg:items-end">
        {images.hero && (
          <Image src={images.hero} alt="" fill sizes="42vw" priority className="-z-20 object-cover" />
        )}
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-gradient-to-t from-black/90 via-black/55 to-black/35"
        />
        <div className="w-full p-10 xl:p-14">
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[.18em] text-white/85">
            <Bolt className="h-4 w-4 text-accent" />
            Tu lugar te espera
          </p>
          <p className="mt-4 font-display text-6xl font-black uppercase leading-[.92] tracking-tighter xl:text-7xl">
            {name}
          </p>
          {landing?.tagline && <p className="mt-4 max-w-sm text-lg text-white/85">{landing.tagline}</p>}
          <ul className="mt-8 space-y-3 text-sm text-white/85">
            {perks.map((p) => (
              <li key={p} className="flex items-start gap-3">
                <Bolt className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                {p}
              </li>
            ))}
          </ul>
        </div>
      </aside>

      <section className="flex items-start justify-center px-4 py-10 sm:px-8 sm:py-14 lg:items-center">
        <div className="w-full max-w-md">
          <h1 className="font-display text-3xl font-black uppercase leading-[1.05] tracking-tight sm:text-4xl">
            {title}
          </h1>
          {intro && <p className="mt-3 text-ink/70">{intro}</p>}
          {context && (
            <p className="mt-5 flex items-start gap-2.5 rounded-xl bg-accent/25 px-4 py-3 text-sm text-ink">
              <Bolt className="mt-0.5 h-4 w-4 shrink-0" />
              {context}
            </p>
          )}
          <div className="mt-6">{children}</div>
          {footer && <div className="mt-8 border-t border-ink/10 pt-5 text-sm text-ink/70">{footer}</div>}
        </div>
      </section>
    </div>
  )
}
