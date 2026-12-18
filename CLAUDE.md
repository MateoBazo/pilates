# CLAUDE.md

Sistema de reservas de pilates para Bolivia, instalación a medida por estudio.

**Antes de cualquier cambio grande lee `STANDARDS.md`** (stack, arquitectura, reglas de reservas, loop de pruebas §11.5, Definition of Done §13).

Reglas clave:
- TypeScript estricto; un solo código base, la personalización va en `studios/<slug>/` (nunca forks).
- La integridad de las reservas la garantiza la base de datos (constraints), no el código.
- Toda funcionalidad pasa el loop de pruebas y `pnpm verify` (3 pasadas limpias) antes de darse por hecha.
- No inventar columnas ni APIs de proveedores: verificar contra el esquema y la documentación real.
- Textos de usuario en español (i18n); código en inglés.

Comandos (necesitan Docker en marcha para la integración):
- `pnpm verify` — typecheck → lint → unit (cobertura ≥95 % en domain) → integración (Postgres real) → concurrencia.
- `pnpm format` — Biome con autocorrección.

Estudios: `pnpm studio:new|check|setup|owner` (ver STANDARDS §4.4). Cada estudio vive en `studios/<slug>/` (config, tema, contenido, assets); `dataStatus: example` no se despliega a producción.

Estado: Fases 0–3 completas (dominio de reservas, configuración por estudio, autenticación OTP + roles y permisos). Siguiente: Fase 4, `apps/web` (Next.js) con el flujo de reserva.

Correo: SMTP propio (`createNotifier(env, branding)`), variables en `.env.example`; en producción sin SMTP la app no arranca.

Registro: la cuenta nace SOLO al verificar el código del correo (registro pendiente). Códigos de 8 dígitos con presupuestos de fallos por email e IP (ADR-0003); la capa web debe pasar `ClientInfo.ip`.

Seguridad: toda operación recibe un `actor` y verifica permisos (`requireAccess`/`requirePermission`) ANTES de tocar datos. Auth: ADR-0003. Los tests se tipan también (`tsc -p tsconfig.tests.json`).

Regla de locks: **cliente → reserva** (ADR-0002). Migraciones: SQL a mano en `packages/db/migrations`.
