# ADR-0006 — Página principal informativa e identidad visual del estudio

- **Estado:** aceptado
- **Fecha:** 2026-12-18

## Contexto
La pantalla principal era un listado simple. El estudio necesita una **landing**: informar (quiénes somos, clases, equipo, precios, cómo llegar) y mostrar los horarios de la semana. Reservar exige tener cuenta. Se tomó como base el prototipo anterior (negro, hueso, cemento y amarillo rayo, fotos reales, títulos en mayúsculas).

## Decisión
- **`/` es la landing**: hero a pantalla completa → **horarios de la semana** (reales, de la base) → manifiesto → pilares con foto → tipos de clase → cómo reservar (con plano de la sala) → frase → equipo → foto → paquetes → preguntas → contacto. El menú lleva a cada sección (`/#horarios`…).
- **Reservar exige sesión:** sin ella, cada clase lleva a `/ingresar` y un aviso lo explica; con sesión de cliente, a `/clases/<id>` (elegir camilla); el personal ve «Ver». Una clase llena se muestra «Completa» y no es enlace.
- **Todo el contenido es del estudio y opcional** (`studios/<slug>/content.es.json` → `landing`, validado por `landingSchema`). Una sección sin datos no se dibuja. Los paquetes y el número de camillas salen de `studio.config.ts`; el nombre, de `config.name` (no hay logo en imagen: el estudio escribe su nombre con la tipografía de la marca).
- **Fotos por estudio:** `studios/<slug>/images.ts` registra las imágenes (`hero`, `texture`, `flexibility`, `strength`, `endurance`, `moment`); las que falten se reemplazan por un bloque oscuro. La plantilla (`studios/_template`) trae el archivo vacío. Se importan de forma estática y Next las optimiza.
- **Marca por variables:** `theme.css` define `--brand-primary` (negro), `--brand-secondary` (amarillo), `--brand-bg` (hueso) y `--brand-text`; la UI no usa colores sueltos. Tipografía display **Archivo** autoalojada (`@fontsource-variable/archivo`), sin pedir nada a Google en cada visita.
- **Sin JavaScript donde no hace falta:** solo el menú del celular es un componente de cliente (se cierra al elegir, con Escape o tocando fuera). El resto es HTML del servidor; las preguntas son `<details>`.
- El encabezado y el pie son comunes a todas las páginas; las páginas interiores conservan su contenedor centrado (`MainShell`).

## Movimiento (portado del prototipo)
- Todo vive en `app/animations.css` + `components/motion.tsx`. Regla: **el HTML sale completo y visible**; solo si el navegador sabe atar animaciones al scroll (`animation-timeline: view()`), o el plan B de JavaScript corre, y la persona no pidió menos movimiento, las piezas se arman. Solo se anima opacidad y transform.
- Qué se mueve: la portada se asienta y su contenido entra escalonado, con paralaje suave y una flecha que invita a bajar; los títulos «se escriben» y su regla amarilla se estira; las fotos de los pilares y el momento se **dibujan** (cortina que se retrae + línea amarilla que baja por el filo); los pasos de reserva se escriben de a uno con su hilo; la sala se arma camilla por camilla y se enciende la elegida; los cuatro rayos se encienden como el neón (el momento protagonista); las tarjetas suben escalonadas y se levantan con el mouse; el menú subraya la sección que se está leyendo.
- Plan B sin `animation-timeline`: `Reveal` marca `es-oculto`/`es-visible` con un `IntersectionObserver`, una sola vez por pieza, y no oculta lo que ya está a la vista al cargar.
- **Menos movimiento** (`prefers-reduced-motion`): se apagan desplazamientos, cortina, línea, paralaje y flecha; quedan solo los fundidos de opacidad. (La regla global que anulaba *todas* las animaciones se quitó: ahora cada animación declara su versión reducida.)
- Pie de página: el cuerpo es una columna (`flex min-h-screen flex-col`) y `<main>` se estira (`flex-1`), así el pie queda al fondo aunque la página sea corta (por ejemplo `/ingresar`).

## Consecuencias
- (+) Cambiar de estudio es cambiar contenido, fotos y variables; no hay que tocar componentes.
- (−) El contenido actual (equipo, textos, dirección, fotos) es de **ejemplo** hasta el relevamiento con el estudio; el pie lo avisa mientras `dataStatus` sea `example`.
- (−) Falta SEO técnico (datos estructurados, sitemap, OG) y una auditoría con axe: fase 8.
- Las fotos del prototipo anterior se usan como material de partida; confirmar con el estudio que tiene los derechos antes de publicar.
