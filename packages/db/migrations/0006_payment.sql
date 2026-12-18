-- Pagos manuales (efectivo / transferencia / QR) confirmados por recepción. Cada pago acredita un lote
-- en el libro mayor de créditos. La fila es inmutable salvo los campos de anulación (una sola vez).
create table payment (
  id              uuid primary key,
  customer_id     uuid not null references customer (id),
  lot_id          uuid not null unique,
  package_id      text not null,
  package_name    text not null,
  credits         integer not null check (credits > 0),
  amount_cents    integer not null check (amount_cents >= 0),
  method          text not null check (method in ('cash', 'transfer', 'qr')),
  reference       text check (reference is null or char_length(reference) <= 120),
  received_by     text not null,
  idempotency_key text not null unique,
  created_at      timestamptz not null,
  voided_at       timestamptz,
  voided_by       text,
  void_reason     text,
  check (
    (voided_at is null and voided_by is null and void_reason is null)
    or (voided_at is not null and voided_by is not null and void_reason is not null)
  )
);

create index payment_customer_idx on payment (customer_id, created_at desc);

create function payment_immutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'payment no se puede borrar (anúlalo)';
  end if;
  if old.voided_at is not null then
    raise exception 'payment ya está anulado';
  end if;
  if (new.id, new.customer_id, new.lot_id, new.package_id, new.package_name, new.credits, new.amount_cents,
      new.method, new.reference, new.received_by, new.idempotency_key, new.created_at)
     is distinct from
     (old.id, old.customer_id, old.lot_id, old.package_id, old.package_name, old.credits, old.amount_cents,
      old.method, old.reference, old.received_by, old.idempotency_key, old.created_at) then
    raise exception 'payment es inmutable: solo se puede anular';
  end if;
  return new;
end $$;

create trigger payment_immutable
  before update or delete on payment
  for each row execute function payment_immutable();
