import { DomainError, type DomainErrorCode } from '@pilates/domain'

/**
 * Texto para la persona usuaria de cada error de dominio (STANDARDS §9.3). Es un `Record` completo:
 * si se agrega un código nuevo y falta su mensaje, no compila.
 */
const messages: Record<DomainErrorCode, string> = {
  BOOKING_INVALID_TRANSITION: 'Esa reserva ya no se puede modificar.',
  BOOKING_NOT_FOUND: 'No encontramos esa reserva.',
  BOOKING_RESOURCE_TAKEN: 'Esa camilla acaba de ser reservada por otra persona. Elige otra.',
  BOOKING_ALREADY_BOOKED: 'Ya tienes una reserva en esta clase.',
  BOOKING_SESSION_STARTED: 'La clase ya empezó o terminó.',
  SESSION_NOT_FOUND: 'No encontramos esa clase.',
  CUSTOMER_NOT_FOUND: 'No encontramos tu cuenta. Vuelve a ingresar.',
  CREDITS_INSUFFICIENT: 'No tienes créditos disponibles. Compra un paquete en recepción.',
  LEDGER_INVALID_ENTRY: 'No se pudo registrar la operación. Intenta de nuevo.',
  IDEMPOTENCY_KEY_REUSED: 'Esta operación ya se había enviado. Revisa tus reservas.',
  POLICY_INVALID: 'La configuración del estudio no es válida. Avísale a recepción.',
  SCHEDULE_DUPLICATE:
    'Ya existe un horario igual (mismo tipo de clase, día y hora). Si lo retiraste, reactívalo.',
  SCHEDULE_INVALID: 'Los datos del horario no son válidos.',
  SESSION_CANCELLED: 'Esta clase fue cancelada.',
  BOOKING_TOO_FAR: 'Todavía no se puede reservar una clase tan lejana.',
  AUTH_UNAUTHENTICATED: 'Ingresa para continuar.',
  AUTH_INVALID_CODE: 'El código es incorrecto o ya venció. Pide uno nuevo.',
  AUTH_CODE_LOCKED: 'Demasiados intentos fallidos. Espera una hora e inténtalo de nuevo.',
  AUTH_RATE_LIMITED: 'Demasiados intentos. Espera unos minutos.',
  AUTH_CONSENT_REQUIRED: 'Debes aceptar el tratamiento de tus datos para registrarte.',
  AUTH_INVALID_CREDENTIALS: 'Correo o contraseña incorrectos.',
  AUTH_LOGIN_LOCKED: 'Demasiados intentos fallidos. Espera una hora o restablece tu contraseña.',
  AUTH_WEAK_PASSWORD:
    'Esa contraseña no es segura: usa al menos 10 caracteres y evita contraseñas comunes o tu correo.',
  AUTH_INVALID_INPUT: 'Revisa los datos ingresados.',
  ATTENDANCE_TOO_EARLY: 'La clase todavía no empezó: la asistencia se marca desde la hora de inicio.',
  PAYMENT_INVALID: 'Revisa los datos del cobro.',
  PAYMENT_NOT_FOUND: 'No encontramos ese pago.',
  PAYMENT_ALREADY_VOIDED: 'Ese pago ya estaba anulado.',
  PAYMENT_CREDITS_USED:
    'No se puede anular: el cliente ya usó, canceló o perdió créditos de ese paquete. Ajusta los créditos a mano.',
  FORBIDDEN: 'No tienes permiso para hacer esto.',
  USER_NOT_FOUND: 'No encontramos ese usuario.',
}

/** Errores propios de los formularios (no son errores de dominio). */
export const FORM_ERRORS = {
  PASSWORD_MISMATCH: 'Las contraseñas no coinciden.',
  NOT_FOUND_CUSTOMER: 'No hay ningún cliente registrado con ese correo.',
} as const
export type FormErrorCode = keyof typeof FORM_ERRORS

export const GENERIC_ERROR = 'Ocurrió un error inesperado. Intenta de nuevo en unos minutos.'

/**
 * Mensaje seguro para mostrar. Los errores que NO son de dominio (SQL, red, bugs) nunca se muestran:
 * podrían revelar nombres de tablas, rutas o datos de otras personas.
 */
export function userMessage(error: unknown): string {
  return error instanceof DomainError ? messages[error.code] : GENERIC_ERROR
}

export const knownErrorCodes = Object.keys(messages) as DomainErrorCode[]
