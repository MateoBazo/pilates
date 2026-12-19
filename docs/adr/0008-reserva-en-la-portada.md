# ADR-0008 — La reserva se hace en la portada, por pasos

- **Estado:** aceptado
- **Fecha:** 2026-12-19

## Contexto
Reservar obligaba a salir de la portada a la página de cada clase (`/clases/<id>`), con un enlace «← Todas las clases» hacia `/clases`. Resultado: al elegir una camilla y volver atrás se caía en una lista aparte, fuera del recorrido de la portada.

## Decisión
- Reservar ocurre **dentro de la portada** (sección Horarios), en pasos: **1 Día y hora → 2 Camilla → 3 Confirmar → listo** (`components/booking.tsx`).
- El estado del asistente vive **en la URL** (`/?dia=…&clase=…&camilla=…#reservar`, `lib/booking-url.ts`), no en memoria del navegador: cada paso es una entrada del historial, «atrás» vuelve al paso anterior de la portada, el enlace se puede compartir y todo funciona sin JavaScript. Los valores de la URL se validan (forma de uuid/fecha) y se contrastan con lo que existe: una clase cancelada, pasada o inexistente, o una camilla ocupada, se ignoran y se vuelve al paso que corresponde.
- Quien no ha ingresado puede mirar y elegir hasta el paso 3; ahí se le pide ingresar o crear cuenta y, al terminar, **vuelve al paso 3 con la misma camilla** (`next=/clases/<id>?camilla=<id>`, ver ADR-0007; la lista cerrada de destinos admite solo esa forma).
- Confirmar es el mismo caso de uso de siempre (`reserveSeat`, con clave de idempotencia por pantalla). Si falla (camilla tomada mientras tanto, sin créditos…) se vuelve al paso de la camilla de esa clase con el mensaje. Al terminar, el paso final muestra «Tu reserva ya está confirmada» con el aviso por WhatsApp (ADR-0005) y enlaces a «Mis reservas» y «Reservar otra clase».
- El selector de días cubre `maxAdvanceBookingDays` (tope 14), para no perder la posibilidad de reservar con más anticipación que la semana mostrada antes.
- `/clases` y `/clases/<id>` **siguen existiendo solo como redirecciones** al asistente (enlaces viejos y destino al volver de ingresar).

## Consecuencias
- (+) Un solo recorrido, sin saltos a páginas sueltas; «atrás» se comporta como se espera.
- (+) Sin estado en el cliente: robusto ante recargas y accesible con teclado/lector de pantalla (cada paso es una región con nombre, el indicador marca `aria-current="step"`).
- (−) Cada paso es una carga de servidor (con `force-dynamic`); aceptable por ser pocas y ligeras.
- (−) La tarjeta «Tu reserva ya está confirmada» sigue existiendo también en `/mis-reservas?ok=reserved` por compatibilidad, pero ya no se llega a ella desde el flujo normal.
