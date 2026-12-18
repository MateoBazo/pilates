# ADR-0004 — Pagos manuales confirmados por recepción

- **Estado:** aceptado
- **Fecha:** 2026-12-18

## Contexto
El MVP no cobra en línea (decisión de producto: efectivo, transferencia o QR que recepción confirma). Hay que acreditar créditos al cliente sin perder rastro de quién cobró qué, sin duplicar por un doble clic y sin poder reescribir la historia.

## Decisión
- Tabla `payment` (migración 0006) + una entrada `purchase` en el libro mayor, **en la misma transacción**. Un pago = un lote de créditos (`lot_id` único). Guarda paquete, precio y créditos **como estaban al cobrar** (cambiar la configuración del estudio no reescribe pagos viejos), método (`cash|transfer|qr`), referencia opcional y quién cobró.
- **Permisos:** cobrar = `payment:confirm` (recepción, admin, owner). Anular = `credits:adjust` (solo admin y owner), con motivo obligatorio. Coach y clientes no cobran ni ven pagos.
- El **paquete se resuelve en el servidor** desde la configuración del estudio: el navegador solo manda el id; nunca el precio ni los créditos.
- **Idempotencia:** clave por formulario; repetirla devuelve el mismo pago (`replayed`). La misma clave para otro cliente/paquete/método es un error, no un reintento.
- **Orden de locks:** cliente → pago (compatible con §5.6.1). Cobrar y anular de un mismo cliente se serializan; clientes distintos no se bloquean (test determinista).
- **Anular** solo si el lote está intacto (una sola entrada, saldo completo). Si el cliente ya usó, canceló o perdió créditos de ese paquete, no se anula: se ajusta a mano. La anulación es una entrada `adjustment` negativa (el libro sigue append-only) y la fila `payment` solo cambia sus campos de anulación, una vez; un trigger impide borrar o editar el resto aunque se use SQL directo.
- En la web, el cliente se busca por correo y la pantalla se identifica por **id** en la URL, no por el correo (dato personal en historiales y logs).

## Consecuencias
- (+) Cada crédito tiene su pago y su responsable; doble clic y reintentos son inofensivos.
- (−) Sin conciliación bancaria ni comprobantes adjuntos todavía. Reembolsos de dinero y ajustes sobre pagos ya usados son manuales (`credits:adjust`, aún sin pantalla).
- Cuando haya pasarela (QR dinámico, Libélula), un proveedor nuevo debe terminar en esta misma tabla y entrada de libro.

## Adenda: ajustes manuales de créditos
`adjustCredits` (`packages/api/src/customers.ts`) cubre regalos, compensaciones y correcciones. Solo admin/owner (`credits:adjust`), motivo obligatorio, máximo 200 por ajuste e idempotente por clave. **Positivo** = lote nuevo con vigencia propia (30 días por defecto). **Negativo** = se descuenta FIFO de los lotes vigentes y falla con `CREDITS_INSUFFICIENT` si no alcanza (nunca queda saldo negativo ni se tocan lotes vencidos). Cada movimiento guarda quién lo hizo. Es la salida para lo que `voidPayment` no puede anular (pago ya usado). La ficha del cliente (`/admin/clientes/<id>`) muestra lotes, movimientos, reservas y pagos; la búsqueda trata los comodines de LIKE como texto literal.
