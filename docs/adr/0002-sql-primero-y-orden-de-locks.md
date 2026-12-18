# ADR-0002 — SQL primero y orden de locks

- **Estado:** aceptado
- **Fecha:** 2026-12-18

## Contexto
Fase 1 (núcleo de reservas). La integridad vive en constraints parciales, triggers (ledger append-only, lote no negativo) y bloqueos de fila, que ningún ORM modela bien.

## Decisión
1. Migraciones SQL a mano (`packages/db/migrations/NNNN_*.sql`), aplicadas por un runner propio con lock consultivo y una transacción por archivo. Acceso con `postgres.js`. Esto **desvía** el stack de v0.4 (Drizzle); se reevaluará al construir el panel admin.
2. Los repositorios solo operan dentro de una transacción (`sql.begin`).
3. Orden de locks fijo: **cliente → reserva**, antes de tocar idempotencia o ledger.
4. Errores de Postgres se traducen por SQLSTATE + nombre de constraint, nunca por el texto.

## Consecuencias
- (+) El esquema es exactamente lo que se ve; los tests de integración lo ejercitan con Postgres real.
- (+) El test de concurrencia detectó un deadlock (`40P01`) por orden de locks incorrecto; quedó corregido y cubierto.
- (−) Sin tipos generados desde el esquema: los repositorios mapean filas a mano.
- (−) Las reservas de un mismo cliente se serializan (aceptable: un cliente no reserva en paralelo masivo).
