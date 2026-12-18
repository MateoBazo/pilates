# ADR-0001 — Stack y arquitectura base

- **Estado:** aceptado
- **Fecha:** 2026-12-18

## Contexto
Producto de reservas de pilates para Bolivia, entregado a medida (una instalación por estudio, pago único). Ver `STANDARDS.md`.

## Decisión
TypeScript estricto, monorepo pnpm, monolito modular (`domain` puro → `api` → adaptadores), PostgreSQL con constraints como garantía de integridad, Vitest + Testcontainers (Postgres real), Biome, CI con GitHub Actions. Despliegue en Docker portable.

## Alternativas descartadas
Microservicios (costo operativo sin necesidad), multi-tenant con RLS (el producto es a medida por estudio), Stripe (no disponible en Bolivia), otros lenguajes (sin necesidad de rendimiento que lo justifique).

## Consecuencias
Un solo lenguaje y tipos compartidos; cada instalación es independiente; la personalización debe ir por configuración, no por forks (§4.4).

## Notas de implementación (Fase 0)
- Las importaciones internas van sin extensión (`./clock`), con `moduleResolution: Bundler`.
- `pnpm verify` falla si Docker no está disponible: no se omiten pruebas de integración en silencio.
- Biome no formatea Markdown (`!**/*.md`) para no reescribir los documentos.
