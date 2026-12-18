import type { Actor } from '@pilates/domain'

/** Actores de prueba (solo para tests). */
export const actorFor = (customerId: string): Actor => ({
  userId: `user-${customerId}`,
  role: 'customer',
  customerId,
})
export const adminActor: Actor = { userId: 'admin-1', role: 'admin' }
export const frontDeskActor: Actor = { userId: 'desk-1', role: 'front_desk' }
export const coachActor: Actor = { userId: 'coach-1', role: 'coach' }
