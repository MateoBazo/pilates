'use client'

import type { ReactNode } from 'react'
import { useFormStatus } from 'react-dom'

/** Botón de envío: mientras el formulario se procesa muestra «cargando» y no admite un segundo clic. */
export function SubmitButton({
  children,
  pending: pendingText,
  className,
}: {
  children: ReactNode
  pending: string
  className: string
}) {
  const { pending } = useFormStatus()
  return (
    <button
      type="submit"
      className={className}
      aria-disabled={pending}
      onClick={(e) => {
        if (pending) e.preventDefault()
      }}
    >
      {pending && (
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="h-4 w-4 animate-spin"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
        >
          <circle cx="12" cy="12" r="9" opacity=".25" />
          <path d="M21 12a9 9 0 0 0-9-9" strokeLinecap="round" />
        </svg>
      )}
      <span aria-live="polite">{pending ? pendingText : children}</span>
    </button>
  )
}
