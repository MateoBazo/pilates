import { getBookingsOf, getCreditBalance, getCustomerName, getSchedule, getSeatMap } from '@pilates/api'
import { studioContentSchema } from '@pilates/studio'
import images from '@studio/images'
import { Booking, type Viewer } from '@/components/booking'
import {
  Band,
  ClassTypes,
  Coaches,
  Contact,
  Faq,
  Hero,
  HowToBook,
  Manifesto,
  Moment,
  Packages,
  Pillars,
  Schedule,
} from '@/components/landing'
import { Reveal } from '@/components/motion'
import { parseBookingState } from '@/lib/booking-url'
import { formatDay, formatTime } from '@/lib/format'
import { container, currentActor } from '@/lib/server'
import { weekDays } from '@/lib/week'
import { reservationMessage, whatsappLink } from '@/lib/whatsapp'

export const dynamic = 'force-dynamic'

/** Página principal: información del estudio y los horarios de la semana. Reservar exige tener sesión. */
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const state = parseBookingState(await searchParams)
  const c = await container()
  const actor = await currentActor()
  const { config } = c.studio
  const content = studioContentSchema.parse(c.studio.content)
  const { landing, contact, social } = content
  const now = c.clock.now()

  // Se puede reservar hasta `maxAdvanceBookingDays` días antes (con un tope de 14 para que el selector sea manejable).
  const span = Math.min(config.policies.maxAdvanceBookingDays, 14)
  const sessions = (
    await getSchedule(c, { from: now, to: new Date(now.getTime() + (span + 1) * 86_400_000) })
  ).filter((s) => s.status === 'scheduled')
  const days = weekDays(now, config.timezone, sessions, span)

  // Paso del asistente de reserva (el estado viene de la URL y se valida contra lo que existe de verdad)
  const chosen = state.clase ? sessions.find((s) => s.id === state.clase) : undefined
  const dia =
    (chosen && days.find((d) => d.sessions.some((s) => s.id === chosen.id))?.key) ||
    (state.dia && days.some((d) => d.key === state.dia) ? state.dia : undefined) ||
    days.find((d) => d.sessions.length > 0)?.key ||
    days[0]?.key ||
    ''
  const seats = chosen ? await getSeatMap(c, chosen.id) : []
  const camilla = seats.find((s) => s.resourceId === state.camilla && !s.taken) ?? null
  const customerId = actor?.role === 'customer' ? actor.customerId : undefined
  const viewer: Viewer = !actor ? 'guest' : customerId ? 'customer' : 'staff'
  const credits = customerId && actor ? await getCreditBalance(c, actor, customerId) : null

  let done: { title: string; when: string; resourceLabel: string; whatsappHref: string } | null = null
  if (state.reservada && actor && customerId) {
    const mine = (await getBookingsOf(c, actor, customerId)).find((b) => b.bookingId === state.reservada)
    if (mine && ['held', 'confirmed'].includes(mine.status)) {
      const when = `${formatDay(mine.startsAt, config.timezone)} · ${formatTime(mine.startsAt, config.timezone)}`
      const fullName = (await getCustomerName(c, actor, customerId)) ?? 'una clienta'
      done = {
        title: mine.title,
        when,
        resourceLabel: mine.resourceLabel,
        whatsappHref: whatsappLink(
          contact.whatsapp,
          reservationMessage({
            studioName: config.name,
            fullName,
            title: mine.title,
            when,
            resourceLabel: mine.resourceLabel,
          }),
        ),
      }
    }
  }
  const thisWeek = days.reduce((n, d) => n + d.sessions.length, 0)

  const facts = [
    `${config.room.reformers} camillas`,
    ...(thisWeek > 0 ? [`${thisWeek} clases esta semana`] : []),
    'Reserva online',
  ]
  const packages = config.packages.filter((p) => p.active !== false)

  return (
    <>
      <Reveal />
      <Hero name={config.name} landing={landing} img={images} facts={facts} />
      <Schedule
        booking={
          <Booking
            days={days}
            timezone={config.timezone}
            dia={dia}
            session={chosen ?? null}
            seats={seats}
            camilla={camilla}
            viewer={viewer}
            credits={credits}
            freeCancelHours={config.policies.freeCancelHoursBefore}
            idempotencyKey={crypto.randomUUID()}
            error={state.e}
            done={done}
          />
        }
      />
      <Manifesto landing={landing} img={images} />
      <Pillars landing={landing} img={images} />
      <ClassTypes landing={landing} />
      <HowToBook landing={landing} reformers={config.room.reformers} />
      <Band text={landing.band} />
      <Coaches landing={landing} />
      <Moment img={images} />
      <Packages packages={packages} />
      <Faq landing={landing} />
      <Contact
        address={contact.address}
        schedule={contact.schedule}
        phone={contact.phone}
        whatsappHref={whatsappLink(contact.whatsapp, `Hola ${config.name}, quisiera más información.`)}
        instagram={social.instagram}
        mapUrl={landing.mapUrl}
      />
    </>
  )
}
