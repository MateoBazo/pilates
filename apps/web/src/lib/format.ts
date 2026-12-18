const LOCALE = 'es-BO'

/** "lun 9 mar" en la zona del estudio (no la del servidor ni la del navegador). */
export function formatDay(instant: Date, timezone: string): string {
  return new Intl.DateTimeFormat(LOCALE, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: timezone,
  })
    .format(instant)
    .replace(/\./g, '')
}

/** "07:00" 24 h en la zona del estudio. */
export function formatTime(instant: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: timezone,
  }).format(instant)
}

/** Clave de día local "YYYY-MM-DD" para agrupar clases. */
export function dayKey(instant: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: timezone,
  }).format(instant)
}

/** Centavos de boliviano → "Bs 80" (sin decimales si es entero). */
export function formatBob(cents: number): string {
  const value = cents / 100
  return `Bs ${Number.isInteger(value) ? value : value.toFixed(2)}`
}
