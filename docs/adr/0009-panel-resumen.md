# ADR-0009 — Panel del estudio: resumen con indicadores y alertas

- **Estado:** aceptado
- **Fecha:** 2026-12-20

## Contexto
El panel era una lista de clases de los próximos 7 días. Para operar un estudio hace falta ver de un vistazo cómo va el día y qué requiere acción. Se consultaron guías y páginas de productos del rubro (Zen Planner, Mindbody, Glofox, Arketa, WellnessLiving, Wodify, Zenoti). Son fuentes de proveedores, no estudios independientes, pero coinciden en lo esencial: **asistencia/ocupación**, **ingresos por origen**, **retención** (clientes en riesgo, abandono), **no-shows**, rendimiento por clase/horario y un panel pensado también para móvil. No encontré datos fiables sobre diseño de alertas ni sobre vencimiento de paquetes, ni un valor de referencia para no-shows; las referencias de ocupación (≈65–85 %) y abandono (<5–6 % mensual) son orientativas y **no se usan como metas en pantalla**.

## Decisión
- **Resumen (`/admin`)** con: indicadores (hoy; y últimos 30 días contra los 30 anteriores: ingresos, ocupación, clientes activos/nuevos, asistencia, no-shows, clases canceladas), **clases de hoy** con estado y ocupación, gráficos de 14 días (ocupación e ingresos), **«Requiere atención»**, horarios con más ocupación y actividad reciente.
- **«Requiere atención»** solo lista cosas accionables, cada una con enlace: clases terminadas con asistencia sin marcar (última semana); clases de las próximas 48 h con menos del 30 % de ocupación; créditos que vencen en 7 días; clientes con créditos vigentes que no reservan hace 21 días (o nunca). Umbrales en constantes (`dashboard.ts`).
- **Agenda** (la lista anterior) pasa a `/admin/agenda`. Menú lateral (en celular, pestañas con desplazamiento) según el rol; la barra superior del equipo queda con un solo acceso «Panel».
- **Datos (`getDashboard`, `packages/api/src/dashboard.ts`):** una función con SQL propio, días **locales** del estudio, solo clases que ya empezaron para la ocupación. Permisos por bloque: operación = `booking:view:any`; ingresos = `report:view`; créditos de clientes = `credits:view:any`; cobros recientes = `payment:confirm`. Lo que el rol no puede ver llega como `null`, no oculto por la interfaz.
- Variaciones con `change()`/`pointsChange()` (dominio, con pruebas de propiedades): sin base de comparación **no se inventa un porcentaje** («nuevo»), y sin datos la ocupación es «—», nunca 0 %.
- Gráficos en HTML/CSS (sin librería), con tabla equivalente para lector de pantalla; la barra de progreso usa `<meter>`.

## Consecuencias
- (+) El equipo ve qué hacer primero; recepción y coach ven solo lo que su rol permite.
- (−) Varias consultas por carga (todas acotadas por fechas); aceptable para un estudio. Si creciera, se pueden cachear unos segundos.
- (−) Cohortes de retención, valor de vida del cliente y rentabilidad por coach quedan fuera: requieren más historia de datos y definiciones del estudio.
