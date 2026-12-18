import { Temporal } from 'temporal-polyfill'
import { DomainError } from '../errors'

/**
 * Clases recurrentes (STANDARDS §8): se definen en HORA LOCAL del estudio ("lunes 07:00") y se
 * materializan como instantes UTC concretos. Así un cambio de horario de verano no mueve la clase.
 */
export interface WeeklySlot {
  /** ISO: 1 = lunes … 7 = domingo. */
  readonly weekday: number
  /** Hora local "HH:MM" (24 h). */
  readonly startTime: string
  readonly durationMinutes: number
}

export interface Occurrence {
  /** Fecha local del estudio "YYYY-MM-DD". */
  readonly localDate: string
  readonly startsAt: Date
  readonly endsAt: Date
}

const invalid = (msg: string) => new DomainError('SCHEDULE_INVALID', msg)
const timeRe = /^([01]\d|2[0-3]):([0-5]\d)$/
const dateRe = /^\d{4}-\d{2}-\d{2}$/
const MAX_RANGE_DAYS = 400

export function assertValidTimezone(timezone: string): void {
  try {
    Temporal.Now.zonedDateTimeISO(timezone)
  } catch {
    throw invalid(`Zona horaria inválida: ${timezone}`)
  }
}

export function assertValidSlot(slot: WeeklySlot): void {
  if (!Number.isInteger(slot.weekday) || slot.weekday < 1 || slot.weekday > 7) {
    throw invalid('weekday debe ser 1 (lunes) a 7 (domingo)')
  }
  if (!timeRe.test(slot.startTime)) throw invalid('startTime debe ser HH:MM (24 h)')
  if (!Number.isInteger(slot.durationMinutes) || slot.durationMinutes < 10 || slot.durationMinutes > 180) {
    throw invalid('durationMinutes debe estar entre 10 y 180')
  }
}

function parseDate(value: string): Temporal.PlainDate {
  if (!dateRe.test(value)) throw invalid(`Fecha inválida (YYYY-MM-DD): ${value}`)
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' })
  } catch {
    throw invalid(`Fecha inexistente: ${value}`)
  }
}

/** Fecha local "YYYY-MM-DD" de un instante en la zona del estudio. */
export function localDateOf(instant: Date, timezone: string): string {
  assertValidTimezone(timezone)
  return Temporal.Instant.fromEpochMilliseconds(instant.getTime())
    .toZonedDateTimeISO(timezone)
    .toPlainDate()
    .toString()
}

/** Día de la semana ISO (1 = lunes … 7 = domingo) de una fecha local "YYYY-MM-DD". */
export function weekdayOf(date: string): number {
  return parseDate(date).dayOfWeek
}

/**
 * Instante UTC de una fecha y hora LOCALES del estudio (para una clase suelta). Misma regla que los horarios
 * semanales: un "hueco" de cambio de hora se corre hacia adelante; una hora ambigua usa la primera pasada.
 */
export function localInstant(date: string, time: string, timezone: string): Date {
  if (!timeRe.test(time)) throw invalid('La hora debe ser HH:MM (24 h)')
  assertValidTimezone(timezone)
  const zoned = parseDate(date).toZonedDateTime({
    timeZone: timezone,
    plainTime: Temporal.PlainTime.from(time),
  })
  return new Date(zoned.epochMilliseconds)
}

export function addDays(date: string, days: number): string {
  return parseDate(date).add({ days }).toString()
}

/**
 * Todas las ocurrencias del horario semanal entre dos fechas locales (ambas incluidas).
 * Un horario que cae en un "hueco" de cambio de hora se corre hacia adelante; uno ambiguo usa la primera pasada.
 */
export function occurrencesBetween(
  slot: WeeklySlot,
  timezone: string,
  fromDate: string,
  toDate: string,
): Occurrence[] {
  assertValidSlot(slot)
  assertValidTimezone(timezone)
  let day = parseDate(fromDate)
  const last = parseDate(toDate)
  if (Temporal.PlainDate.compare(day, last) > 0) throw invalid('fromDate no puede ser posterior a toDate')
  if (day.until(last, { largestUnit: 'days' }).days > MAX_RANGE_DAYS) {
    throw invalid(`El rango no puede superar ${MAX_RANGE_DAYS} días`)
  }

  const time = Temporal.PlainTime.from(slot.startTime)
  day = day.add({ days: (slot.weekday - day.dayOfWeek + 7) % 7 })
  const out: Occurrence[] = []
  for (; Temporal.PlainDate.compare(day, last) <= 0; day = day.add({ days: 7 })) {
    const zoned = day.toZonedDateTime({ timeZone: timezone, plainTime: time })
    const startsAt = new Date(zoned.epochMilliseconds)
    out.push({
      localDate: day.toString(),
      startsAt,
      endsAt: new Date(startsAt.getTime() + slot.durationMinutes * 60_000),
    })
  }
  return out
}
