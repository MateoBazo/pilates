import { redirect } from 'next/navigation'
import { bookingUrl, parseBookingState } from '@/lib/booking-url'

/**
 * Antes cada clase tenía su página. Reservar ahora se hace en la portada, por pasos: esta dirección (que también
 * es el destino al volver de ingresar) lleva al paso de la clase, o al de confirmar si ya traía camilla.
 */
export default async function Clase({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}): Promise<never> {
  const { id } = await params
  const { clase, camilla } = parseBookingState({ clase: id, camilla: (await searchParams).camilla })
  redirect(bookingUrl({ clase, camilla }))
}
