import { redirect } from 'next/navigation'
import { bookingUrl } from '@/lib/booking-url'

/** Reservar ahora se hace en la portada, por pasos: esta dirección antigua lleva allí. */
export default function Clases(): never {
  redirect(bookingUrl({}))
}
