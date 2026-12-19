/**
 * A dónde volver después de ingresar. Solo se acepta la página de una clase (`/clases/<uuid>`, opcionalmente con `?camilla=<uuid>`): una lista
 * cerrada, nunca una URL arbitraria (evita redirecciones abiertas hacia otros sitios).
 */
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const CLASS_PATH = new RegExp(`^/clases/${UUID}(\\?camilla=${UUID})?$`, 'i')

export function safeNext(raw: unknown): string | null {
  return typeof raw === 'string' && CLASS_PATH.test(raw) ? raw : null
}

/** `/ingresar` (o la ruta dada) llevando el destino, si es válido. */
export function withNext(path: string, next: string | null): string {
  return next ? `${path}?next=${encodeURIComponent(next)}` : path
}
