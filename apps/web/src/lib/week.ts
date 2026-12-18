import { dayKey } from './format'

export interface WeekSession {
  id: string
  title: string
  startsAt: Date
  available: number
  capacity: number
}

export interface WeekDay<T extends WeekSession> {
  /** "YYYY-MM-DD" en la zona del estudio. */
  key: string
  /** "Lun", "Mar"… */
  weekday: string
  /** "9 mar". */
  date: string
  isToday: boolean
  sessions: T[]
}

const DAY_MS = 86_400_000

function parts(instant: Date, timezone: string): { weekday: string; date: string } {
  const weekday = new Intl.DateTimeFormat('es-BO', { weekday: 'short', timeZone: timezone })
    .format(instant)
    .replace(/\./g, '')
  const date = new Intl.DateTimeFormat('es-BO', { day: 'numeric', month: 'short', timeZone: timezone })
    .format(instant)
    .replace(/\./g, '')
    .replace(/\sde\s/g, ' ')
  return { weekday: weekday.charAt(0).toUpperCase() + weekday.slice(1), date }
}

/**
 * Los próximos `days` días calendario del estudio (hoy incluido), cada uno con sus clases ordenadas por hora.
 * Los días sin clases aparecen igual (vacíos): la grilla semanal siempre tiene la misma forma.
 */
export function weekDays<T extends WeekSession>(
  now: Date,
  timezone: string,
  sessions: readonly T[],
  days = 7,
): WeekDay<T>[] {
  const byKey = new Map<string, T[]>()
  for (const s of sessions) {
    const k = dayKey(s.startsAt, timezone)
    byKey.set(k, [...(byKey.get(k) ?? []), s])
  }
  const today = dayKey(now, timezone)
  const out: WeekDay<T>[] = []
  const seen = new Set<string>()
  // Se avanza de a 12 h para no saltarse ni repetir un día si el huso tuviera cambio de horario.
  for (let i = 0; out.length < days && i < days * 4; i++) {
    const at = new Date(now.getTime() + (i * DAY_MS) / 2)
    const key = dayKey(at, timezone)
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      key,
      ...parts(at, timezone),
      isToday: key === today,
      sessions: [...(byKey.get(key) ?? [])].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()),
    })
  }
  return out
}
