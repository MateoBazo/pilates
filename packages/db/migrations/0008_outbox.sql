-- Bandeja de salida (STANDARDS §4.3): el aviso se guarda en la MISMA transacción que el hecho que lo causa,
-- y un worker lo envía después, con reintentos. Si la transacción falla, no hay aviso; si el correo falla,
-- el hecho (la reserva) sigue en pie y el aviso se reintenta.
create table outbox_event (
  id              uuid primary key,
  kind            text not null check (kind in ('booking_confirmed', 'booking_cancelled', 'class_cancelled', 'payment_recorded')),
  customer_id     uuid not null references customer (id),
  -- Datos para armar el correo (títulos, fechas en UTC, montos). Sin contraseñas ni códigos.
  payload         jsonb not null,
  -- Un mismo hecho nunca genera dos avisos (p. ej. 'booking_confirmed:<bookingId>').
  dedupe_key      text not null unique,
  status          text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'skipped')),
  attempts        integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null,
  -- Reserva temporal del worker: si se cae a mitad, el aviso se libera solo al vencer.
  locked_until    timestamptz,
  -- Solo un código estable (SEND_FAILED…), nunca el texto del error: podría traer direcciones de correo.
  last_error      text,
  created_at      timestamptz not null,
  sent_at         timestamptz,
  check ((status = 'sent') = (sent_at is not null))
);

create index outbox_due_idx on outbox_event (next_attempt_at) where status = 'pending';
create index outbox_customer_idx on outbox_event (customer_id);
