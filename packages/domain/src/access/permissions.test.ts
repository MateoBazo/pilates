import { describe, expect, it } from 'vitest'
import {
  type Actor,
  can,
  canAssignRole,
  type Permission,
  permissions,
  type Role,
  requireAccess,
  requirePermission,
  roles,
} from './permissions'

// Matriz ESCRITA A MANO, independiente de la implementación: lo que no está aquí está prohibido.
const expected: Record<Role, Permission[]> = {
  customer: [
    'booking:create:own',
    'booking:cancel:own',
    'booking:view:own',
    'credits:view:own',
    'package:request:own',
  ],
  coach: ['booking:view:any', 'attendance:mark'],
  front_desk: [
    'booking:create:any',
    'booking:cancel:any',
    'booking:view:any',
    'attendance:mark',
    'credits:view:any',
    'payment:confirm',
    'customer:manage',
  ],
  admin: [
    'booking:create:any',
    'booking:cancel:any',
    'booking:view:any',
    'attendance:mark',
    'credits:view:any',
    'payment:confirm',
    'customer:manage',
    'credits:adjust',
    'class:manage',
    'staff:manage',
    'report:view',
  ],
  owner: [
    'booking:create:any',
    'booking:cancel:any',
    'booking:view:any',
    'attendance:mark',
    'credits:view:any',
    'payment:confirm',
    'customer:manage',
    'credits:adjust',
    'class:manage',
    'staff:manage',
    'report:view',
    'studio:settings',
  ],
}

describe('matriz de permisos', () => {
  it('cada rol tiene EXACTAMENTE los permisos esperados (ni uno más, ni uno menos)', () => {
    for (const role of roles) {
      const granted = permissions.filter((p) => can(role, p)).sort()
      expect(granted, `rol ${role}`).toEqual([...expected[role]].sort())
    }
  })

  it('solo el owner cambia la configuración del estudio', () => {
    expect(roles.filter((r) => can(r, 'studio:settings'))).toEqual(['owner'])
  })

  it('solo admin y owner ajustan créditos a mano', () => {
    expect(roles.filter((r) => can(r, 'credits:adjust')).sort()).toEqual(['admin', 'owner'])
  })

  it('el cliente no tiene ningún permiso :any ni de gestión', () => {
    const anyOrAdmin = permissions.filter(
      (p) => can('customer', p) && (p.endsWith(':any') || !p.includes(':own')),
    )
    expect(anyOrAdmin).toEqual([])
  })
})

describe('requirePermission / requireAccess', () => {
  const customer: Actor = { userId: 'u1', role: 'customer', customerId: 'c1' }
  const desk: Actor = { userId: 'u2', role: 'front_desk' }

  it('requirePermission lanza FORBIDDEN si el rol no lo tiene', () => {
    expect(() => requirePermission(customer, 'payment:confirm')).toThrowError(
      expect.objectContaining({ code: 'FORBIDDEN' }),
    )
    expect(() => requirePermission(desk, 'payment:confirm')).not.toThrow()
  })

  it('un cliente accede a lo suyo y NO a lo de otro cliente', () => {
    expect(() => requireAccess(customer, 'booking:view', 'c1')).not.toThrow()
    expect(() => requireAccess(customer, 'booking:view', 'c2')).toThrowError(
      expect.objectContaining({ code: 'FORBIDDEN' }),
    )
    expect(() => requireAccess(customer, 'credits:view', 'c2')).toThrow()
  })

  it('recepción accede a cualquier cliente', () => {
    expect(() => requireAccess(desk, 'booking:cancel', 'cualquiera')).not.toThrow()
  })

  it('un cliente sin customerId asociado nunca pasa el alcance own', () => {
    const huérfano: Actor = { userId: 'u3', role: 'customer' }
    expect(() => requireAccess(huérfano, 'booking:view', 'c1')).toThrow()
    expect(() => requireAccess(huérfano, 'booking:view', undefined as unknown as string)).toThrow()
  })

  it('el coach no crea ni cancela reservas, solo las ve', () => {
    const coach: Actor = { userId: 'u4', role: 'coach' }
    expect(() => requireAccess(coach, 'booking:view', 'c1')).not.toThrow()
    expect(() => requireAccess(coach, 'booking:create', 'c1')).toThrow()
    expect(() => requireAccess(coach, 'booking:cancel', 'c1')).toThrow()
  })
})

describe('canAssignRole', () => {
  it.each([
    ['owner', 'owner', true],
    ['owner', 'admin', true],
    ['owner', 'coach', true],
    ['owner', 'front_desk', true],
    ['owner', 'customer', false],
    ['admin', 'coach', true],
    ['admin', 'front_desk', true],
    ['admin', 'admin', false],
    ['admin', 'owner', false],
    ['admin', 'customer', false],
    ['front_desk', 'coach', false],
    ['coach', 'coach', false],
    ['customer', 'front_desk', false],
  ] as const)('%s asigna %s → %s', (actor, target, ok) => {
    expect(canAssignRole(actor, target)).toBe(ok)
  })
})
