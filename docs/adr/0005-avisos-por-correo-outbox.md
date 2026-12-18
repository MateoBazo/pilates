# ADR-0005 — Avisos por correo con bandeja de salida (outbox)

- **Estado:** aceptado
- **Fecha:** 2026-12-18

## Contexto
El cliente debe enterarse de lo que pasa con su dinero y sus clases: reserva confirmada, reserva cancelada, clase cancelada por el estudio y pago recibido. Un SMTP caído o lento **no puede** tumbar una reserva, ni hacer que se pierda el aviso (STANDARDS §4.3).

## Decisión
- **Avisos solo al cliente** (decisión del equipo). El estudio no recibe correos por cada reserva; se informa por el panel.
- **Outbox transaccional** (migración 0008, tabla `outbox_event`): el aviso se guarda **en la misma transacción** que el hecho (`reserveSeat`, `cancelBooking`, `cancelSession`, `recordManualPayment`). Si la transacción falla, no hay aviso; si el correo falla después, el hecho sigue en pie.
- **Sin duplicados:** cada aviso tiene una `dedupe_key` única (`booking_confirmed:<id>`, `class_cancelled:<clase>:<cliente>`…). Repetir una reserva con la misma clave de idempotencia no genera otro correo.
- **Worker** (`processOutbox`, arranca con la web vía `instrumentation.ts`, cada 15 s; `OUTBOX_WORKER=off` lo apaga): toma un lote con `FOR UPDATE SKIP LOCKED` y lo **reserva** (`locked_until`) mientras envía. Varios procesos a la vez no duplican; si uno muere a mitad, la reserva vence y otro retoma.
- **Reintentos con espera creciente:** 1 min, 5 min, 30 min, 2 h, 6 h; a los 6 intentos queda `failed`. Un payload corrupto falla de inmediato (reintentar no lo arregla). Un cliente sin correo queda `skipped`.
- **Garantía: al menos una vez.** Si el proceso muere justo después de enviar y antes de anotarlo, el aviso se reenvía. Es preferible a perderlo.
- **Visibilidad:** el owner ve en el panel cuántos avisos fallaron (`getOutboxHealth`); en la base solo queda un código estable (`SEND_FAILED`, `INVALID_PAYLOAD`, `NO_EMAIL`), nunca el texto del error (podría traer direcciones). El detalle va al log del operador.
- **Correos:** texto plano + HTML mínimo, **sin enlaces ni imágenes remotas** (nada que suplantar), todo escapado, asunto sin saltos de línea, horas en la **zona del estudio**. Los textos de usuario (nombre, título de clase, motivo) se escapan en el HTML.
- La interfaz `Notifier` gana `sendEmail(to, email)`; el SMTP propio la implementa igual que `sendOtp` (mismas validaciones de destinatario).

## Consecuencias
- (+) Reservar sigue funcionando con el correo caído; los avisos se recuperan solos al volver el SMTP.
- (+) Agregar un aviso nuevo = un `kind` en la migración, su plantilla en `event-email.ts` y un `enqueueOutbox` en la transacción del hecho.
- (−) Sin plantillas editables por estudio ni preferencias de notificación todavía (son transaccionales, no publicidad).
- (−) Los avisos `sent` se acumulan; falta una limpieza periódica (conviene borrar los de más de 90 días antes del piloto).
- WhatsApp (post-MVP) es otro adaptador sobre esta misma bandeja.
