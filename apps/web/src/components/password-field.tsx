'use client'

import { useState } from 'react'
import { authInput, authLabel } from '@/lib/ui'

/**
 * Campo de contraseña con «Mostrar/Ocultar» (para revisar lo escrito, sobre todo en el celular). Se puede pegar
 * y respeta los atributos de autocompletado para que el gestor de contraseñas del navegador funcione.
 */
export function PasswordField({
  id,
  name,
  label,
  autoComplete,
  minLength,
  maxLength = 128,
  hint,
  aside,
}: {
  id: string
  name: string
  label: string
  autoComplete: 'current-password' | 'new-password'
  minLength?: number
  maxLength?: number
  hint?: string
  /** Texto a la derecha de la etiqueta (por ejemplo «¿Olvidaste tu contraseña?»). */
  aside?: React.ReactNode
}) {
  const [visible, setVisible] = useState(false)
  const hintId = hint ? `${id}-hint` : undefined
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label className={authLabel} htmlFor={id}>
          {label}
        </label>
        {aside}
      </div>
      <div className="relative">
        <input
          id={id}
          name={name}
          type={visible ? 'text' : 'password'}
          required
          minLength={minLength}
          maxLength={maxLength}
          autoComplete={autoComplete}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby={hintId}
          className={`${authInput} pr-24`}
        />
        <button
          type="button"
          aria-pressed={visible}
          onClick={() => setVisible((v) => !v)}
          className="absolute inset-y-1 right-1 rounded-lg px-3 text-sm font-medium text-ink/70 hover:bg-ink/5 hover:text-ink"
        >
          {visible ? 'Ocultar' : 'Mostrar'}
        </button>
      </div>
      {hint && (
        <p id={hintId} className="mt-1.5 text-xs text-ink/65">
          {hint}
        </p>
      )}
    </div>
  )
}
