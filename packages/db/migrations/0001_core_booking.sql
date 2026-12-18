-- Núcleo de reservas (STANDARDS §5). La integridad la garantiza la base de datos.

create table customer (
  id         uuid primary key default gen_random_uuid(),
  full_name  text not null check (length(trim(full_name)) > 0),
  phone      text not null check (length(trim(phone)) > 0),
  email      text,
  created_at timestamptz not null default now()
);

-- Una camilla (reformer). Las 10 de PilatesBO se cargan por seed/configuración del estudio.
create table resource (
  id       uuid primary key default gen_random_uuid(),
  label    text not null unique,
  position integer not null unique check (position > 0)
);

create table class_session (
  id         uuid primary key default gen_random_uuid(),
  title      text not null,
  starts_at  timestamptz not null,
  ends_at    timestamptz not null,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);

create table booking (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references class_session (id),
  resource_id uuid not null references resource (id),
  customer_id uuid not null references customer (id),
  status      text not null check (status in ('held', 'confirmed', 'attended', 'no_show', 'cancelled', 'expired')),
  held_until  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (status <> 'held' or held_until is not null)
);

-- §5.2: una camilla, una reserva activa por clase. Solo cancelled/expired liberan el lugar.
-- El predicado debe coincidir con `seatOccupyingStatuses` del dominio (lo verifica un test).
create unique index booking_resource_active_uq
  on booking (session_id, resource_id)
  where status in ('held', 'confirmed', 'attended', 'no_show');

-- Un cliente no puede tener dos reservas activas en la misma clase.
create unique index booking_customer_active_uq
  on booking (session_id, customer_id)
  where status in ('held', 'confirmed', 'attended', 'no_show');

create index booking_customer_idx on booking (customer_id);

-- §5.5: libro mayor append-only. El saldo es la suma, nunca un campo.
create table credit_ledger (
  id          uuid primary key,
  customer_id uuid not null references customer (id),
  lot_id      uuid not null,
  kind        text not null check (kind in ('purchase', 'use', 'refund', 'expiry', 'adjustment')),
  credits     integer not null check (credits <> 0),
  expires_at  timestamptz,
  booking_id  uuid references booking (id),
  reason      text,
  actor       text,
  occurred_at timestamptz not null,
  -- espejo de `validateEntry` del dominio
  check (
    (kind = 'purchase'   and credits > 0 and expires_at is not null)
    or (kind = 'use'     and credits < 0 and booking_id is not null)
    or (kind = 'refund'  and credits > 0 and booking_id is not null)
    or (kind = 'expiry'  and credits < 0)
    or (kind = 'adjustment' and reason is not null and ((credits > 0 and expires_at is not null) or credits < 0))
  )
);

create index credit_ledger_customer_idx on credit_ledger (customer_id);
create index credit_ledger_lot_idx on credit_ledger (lot_id);

create function credit_ledger_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'credit_ledger es append-only: no se permite % (use una entrada compensatoria)', tg_op
    using errcode = 'restrict_violation';
end $$;

create trigger credit_ledger_no_update_delete
  before update or delete on credit_ledger
  for each row execute function credit_ledger_append_only();

create trigger credit_ledger_no_truncate
  before truncate on credit_ledger
  for each statement execute function credit_ledger_append_only();

-- Red de seguridad: ningún lote puede quedar con saldo negativo.
-- (La serialización por cliente la hace la capa de aplicación con `lockCustomer`.)
create function credit_ledger_lot_not_negative() returns trigger language plpgsql as $$
begin
  if (select coalesce(sum(credits), 0) from credit_ledger where lot_id = new.lot_id) < 0 then
    raise exception 'El lote % quedaría con saldo negativo', new.lot_id
      using errcode = 'check_violation', constraint = 'credit_ledger_lot_not_negative';
  end if;
  return null;
end $$;

create trigger credit_ledger_lot_not_negative
  after insert on credit_ledger
  for each row execute function credit_ledger_lot_not_negative();

-- §5.6: idempotencia.
create table idempotency_key (
  key         text primary key,
  customer_id uuid not null references customer (id),
  result      jsonb,
  created_at  timestamptz not null default now()
);
