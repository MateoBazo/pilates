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

Estudios: `pnpm studio:new|check|setup` (ver STANDARDS §4.4). Cada estudio vive en `studios/<slug>/` (config, tema, contenido, assets); `dataStatus: example` no se despliega a producción.

Estado: Fases 0, 1 y 2 completas (dominio de reservas + configuración por estudio con PilatesBO, 10 camillas). Siguiente: Fase 3, autenticación y roles.

Regla de locks: **cliente → reserva** (ADR-0002). Migraciones: SQL a mano en `packages/db/migrations`.
