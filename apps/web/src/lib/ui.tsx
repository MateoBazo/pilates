import { DomainError, type DomainErrorCode } from '@pilates/domain'
import type { ReactNode } from 'react'
import { FORM_ERRORS, type FormErrorCode, GENERIC_ERROR, knownErrorCodes, userMessage } from './messages'

/** Mensaje de error a partir de un código recibido por URL. Solo códigos conocidos: nunca texto libre. */
export function errorFromCode(code: string | undefined): string | null {
  if (!code) return null
  if (code in FORM_ERRORS) return FORM_ERRORS[code as FormErrorCode]
  return knownErrorCodes.includes(code as DomainErrorCode)
    ? userMessage(new DomainError(code as DomainErrorCode, ''))
    : GENERIC_ERROR
}

export const OK_MESSAGES = {
  reserved: 'Reserva confirmada. ¡Te esperamos!',
  cancelled: 'Reserva cancelada.',
  'cancelled-late': 'Reserva cancelada. Como fue cerca de la hora de la clase, el crédito no se devuelve.',
  'session-cancelled': 'La clase fue cancelada y se devolvieron los créditos.',
  'password-changed': 'Tu contraseña se actualizó.',
  attendance: 'Asistencia guardada.',
  adjusted: 'Ajuste de créditos guardado.',
  charged: 'Cobro registrado y créditos acreditados.',
  voided: 'Pago anulado y créditos retirados.',
} as const
export type OkCode = keyof typeof OK_MESSAGES

export function Notice({ error, ok }: { error?: string | undefined; ok?: string | undefined }): ReactNode {
  const err = errorFromCode(error)
  const good = ok && ok in OK_MESSAGES ? OK_MESSAGES[ok as OkCode] : null
  if (!err && !good) return null
  return (
    <p
      role={err ? 'alert' : 'status'}
      className={`mb-6 rounded-lg border px-4 py-3 text-sm ${err ? 'border-red-300 bg-red-50 text-red-900' : 'border-emerald-300 bg-emerald-50 text-emerald-900'}`}
    >
      {err ?? good}
    </p>
  )
}

export const btn =
  'inline-flex min-h-11 items-center justify-center rounded-lg bg-brand px-5 text-sm font-medium text-white transition-colors hover:opacity-90 active:scale-[0.98] disabled:opacity-50'
export const btnGhost =
  'inline-flex min-h-11 items-center justify-center rounded-lg border border-brand/30 px-5 text-sm font-medium text-brand transition-colors hover:bg-brand/5'
export const input =
  'min-h-11 w-full rounded-lg border border-ink/20 bg-white px-3 text-base outline-none focus:border-brand'
