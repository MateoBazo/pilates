import { isIP } from 'node:net'

/**
 * IP real del cliente, para los límites por IP del acceso (ADR-0003).
 *
 * Las cabeceras `X-Forwarded-For` / `X-Real-IP` las puede escribir CUALQUIER cliente, así que solo se
 * leen si la instalación declara `TRUST_PROXY=true` (es decir, corre detrás de nuestro proxy inverso, que
 * agrega la IP que él vio). En `X-Forwarded-For` se toma la entrada de más a la DERECHA: es la que agregó
 * nuestro proxy; las de la izquierda las pudo inventar el cliente.
 * Sin proxy de confianza devuelve `undefined` (no hay IP fiable) y los límites por email siguen aplicando.
 */
export function clientIpFrom(
  headers: { get(name: string): string | null },
  trustProxy: boolean,
): string | undefined {
  if (!trustProxy) return undefined
  const forwarded = headers.get('x-forwarded-for')
  const candidate = forwarded ? forwarded.split(',').at(-1)?.trim() : headers.get('x-real-ip')?.trim()
  if (!candidate || candidate.length > 45) return undefined
  return isIP(candidate) ? candidate : undefined
}
