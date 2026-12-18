import { DomainError } from '../errors'

/**
 * Matriz de permisos ÚNICA (STANDARDS §6). Se verifica en cada caso de uso, nunca solo en la UI.
 * `:own` = solo sobre recursos propios; `:any` = sobre los de cualquier cliente.
 */
export const roles = ['owner', 'admin', 'coach', 'front_desk', 'customer'] as const
export type Role = (typeof roles)[number]

export const staffRoles = ['owner', 'admin', 'coach', 'front_desk'] as const satisfies readonly Role[]

export const permissions = [
  'booking:create:own',
  'booking:create:any',
  'booking:cancel:own',
  'booking:cancel:any',
  'booking:view:own',
  'booking:view:any',
  'attendance:mark',
  'credits:view:own',
  'credits:view:any',
  'credits:adjust',
  'package:request:own',
  'payment:confirm',
  'customer:manage',
  'class:manage',
  'staff:manage',
  'report:view',
  'studio:settings',
] as const
export type Permission = (typeof permissions)[number]

const customerPerms: Permission[] = [
  'booking:create:own',
  'booking:cancel:own',
  'booking:view:own',
  'credits:view:own',
  'package:request:own',
]

const frontDeskPerms: Permission[] = [
  'booking:create:any',
  'booking:cancel:any',
  'booking:view:any',
  'attendance:mark',
  'credits:view:any',
  'payment:confirm',
  'customer:manage',
]

const adminPerms: Permission[] = [
  ...frontDeskPerms,
  'credits:adjust',
  'class:manage',
  'staff:manage',
  'report:view',
]

const matrix: Record<Role, ReadonlySet<Permission>> = {
  customer: new Set(customerPerms),
  // El coach ve su agenda y marca asistencia; no toca reservas, dinero ni clientes.
  coach: new Set<Permission>(['booking:view:any', 'attendance:mark']),
  front_desk: new Set(frontDeskPerms),
  admin: new Set(adminPerms),
  owner: new Set<Permission>([...adminPerms, 'studio:settings']),
}

export function can(role: Role, permission: Permission): boolean {
  return matrix[role].has(permission)
}

/** Quién actúa. `customerId` solo existe para el rol `customer`. */
export interface Actor {
  readonly userId: string
  readonly role: Role
  readonly customerId?: string | undefined
}

const forbidden = (what: string) => new DomainError('FORBIDDEN', `No tienes permiso para ${what}`)

/** Exige un permiso sin alcance (p. ej. `payment:confirm`). */
export function requirePermission(actor: Actor, permission: Permission): void {
  if (!can(actor.role, permission)) throw forbidden(permission)
}

/**
 * Exige `<base>:any`, o `<base>:own` si el recurso pertenece al propio actor.
 * Un cliente sin `customerId` asociado nunca pasa el alcance `own`.
 */
export function requireAccess(
  actor: Actor,
  base: 'booking:create' | 'booking:cancel' | 'booking:view' | 'credits:view',
  ownerCustomerId: string,
): void {
  if (can(actor.role, `${base}:any` as Permission)) return
  if (
    can(actor.role, `${base}:own` as Permission) &&
    actor.customerId !== undefined &&
    actor.customerId === ownerCustomerId
  ) {
    return
  }
  throw forbidden(base)
}

/** Un owner crea cualquier rol del equipo; un admin solo coach y recepción. Nadie crea clientes por aquí. */
export function canAssignRole(actorRole: Role, target: Role): boolean {
  if (target === 'customer' || !can(actorRole, 'staff:manage')) return false
  if (actorRole === 'owner') return true
  return target === 'coach' || target === 'front_desk'
}
