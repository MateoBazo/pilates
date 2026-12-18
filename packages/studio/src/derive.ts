import type { StudioConfig } from './schema'

/** Camillas que el estudio tiene, listas para sembrar en la base de datos. */
export function resourcesFromConfig(cfg: StudioConfig): Array<{ label: string; position: number }> {
  return Array.from({ length: cfg.room.reformers }, (_, i) => ({
    label: `${cfg.room.labelPrefix} ${i + 1}`,
    position: i + 1,
  }))
}

/** Vencimiento de un paquete comprado en `from`. */
export function packageExpiry(validityDays: number, from: Date): Date {
  return new Date(from.getTime() + validityDays * 86_400_000)
}

export function formatPrice(cents: number, locale: string, currency: string): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100)
}
