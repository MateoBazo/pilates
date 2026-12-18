/**
 * Cookie de sesión. En producción usa el prefijo `__Host-`, que el navegador solo acepta si es Secure,
 * sin Domain y con Path=/ : así un subdominio comprometido no puede pisarla.
 * `SameSite=Lax` + las acciones del servidor de Next (que rechazan peticiones cuyo Origin no coincide con el
 * Host) forman la defensa CSRF; `HttpOnly` impide que un script de la página la lea.
 */
export const SESSION_COOKIE_DEV = 'pilates_session'
export const SESSION_COOKIE_PROD = '__Host-pilates_session'

export interface CookieSpec {
  name: string
  options: {
    httpOnly: true
    secure: boolean
    sameSite: 'lax'
    path: '/'
    expires: Date
  }
}

export const sessionCookieName = (production: boolean) =>
  production ? SESSION_COOKIE_PROD : SESSION_COOKIE_DEV

export function sessionCookie(production: boolean, expires: Date): CookieSpec {
  return {
    name: sessionCookieName(production),
    options: { httpOnly: true, secure: production, sameSite: 'lax', path: '/', expires },
  }
}
