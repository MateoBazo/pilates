# ADR-0003 — Autenticación propia: OTP por email + sesiones opacas

- **Estado:** aceptado — **decisión firme del equipo: la autenticación es propia, sin servicios externos de autenticación**
- **Fecha:** 2026-12-18

## Contexto
STANDARDS v0.4 proponía Better Auth. En Fase 3 todavía no existe `apps/web` (el framework HTTP que Better Auth necesita) y la librería trae su propio esquema y adaptador de ORM, lo que choca con el enfoque SQL-primero (ADR-0002).
El producto solo necesita acceso **sin contraseña** para clientes y equipo.

## Decisión
Implementar el mínimo necesario en `packages/api` + `packages/db`, detrás de interfaces (`Notifier`, funciones `requestLoginCode` / `verifyLoginCode` / `authenticate`):
- **Código OTP de 6 dígitos**, 10 min de vigencia, un solo uso, máx. 5 intentos, máx. 5 pedidos por email cada 15 min. En la base solo se guarda un **HMAC-SHA256** atado al id del desafío (secreto del servidor ≥ 32 caracteres), nunca el código.
- **Sesiones opacas** de 30 días: token aleatorio de 256 bits; en la base solo su SHA-256. Se revocan al cerrar sesión o desactivar la cuenta.
- **Sin enumeración de usuarios**: pedir código y registrarse responden igual exista o no el email; los errores de código son genéricos.
- **Verificación atómica**: bloqueo por email (advisory lock) + `FOR UPDATE` sobre el último desafío, ordenado por una secuencia (`seq`), no por `created_at` (puede empatar).
- **Permisos**: matriz única en `domain/access`, exigida en cada caso de uso (`requireAccess` / `requirePermission`).
- El primer owner se crea con `pnpm studio:owner` y solo una vez por instalación.

## Alternativas
- **Better Auth y otros servicios de identidad (Auth0, Clerk, Firebase Auth…)**: descartados por decisión del equipo; la identidad y las sesiones viven en la base de cada estudio.
- **Contraseñas**: más superficie de ataque (hash, recuperación, filtraciones) sin ventaja para este público.

## Consecuencias
- (+) Cero dependencias nuevas de auth; todo probado con Postgres real, incluida la concurrencia (canje doble, fuerza bruta paralela, ráfagas de pedidos).
- (−) Auth propia exige disciplina: revisar con `/security-review` antes del piloto y cuando se agregue la capa HTTP (cookies, CSRF, cabeceras).
- (−) Falta el proveedor de email real (decisión C); hoy hay `consoleNotifier` (se niega en producción) y `memoryNotifier` (tests).
- Pendiente para la capa web: cookie `httpOnly` + `Secure` + `SameSite=Lax`, protección CSRF y rate limiting por IP (el límite actual es por email).
