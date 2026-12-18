-- Clases recurrentes y sesiones (STANDARDS §8). Los ids de tipo de clase y de coach salen de la
-- configuración del estudio (studios/<slug>/studio.config.ts), por eso son texto.

create table class_template (
  id               uuid primary key default gen_random_uuid(),
  title            text not null check (length(trim(title)) > 0),
  class_type_id    text not null,
  coach_id         text,
  weekday          smallint not null check (weekday between 1 and 7),
  -- hora LOCAL del estudio; las sesiones se materializan en UTC con la zona del estudio
  start_time       time not null,
  duration_minutes integer not null check (duration_minutes between 10 and 180),
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  unique (class_type_id, weekday, start_time)
);

alter table class_session
  add column template_id   uuid references class_template (id),
  add column class_type_id text,
  add column coach_id      text,
  add column status        text not null default 'scheduled' check (status in ('scheduled', 'cancelled')),
  add column cancelled_at  timestamptz,
  add column cancel_reason text,
  add check ((status = 'cancelled') = (cancelled_at is not null));

-- Materializar dos veces (o dos procesos a la vez) nunca duplica una sesión.
create unique index class_session_template_start_uq
  on class_session (template_id, starts_at) where template_id is not null;

create index class_session_starts_idx on class_session (starts_at);
create index booking_session_idx on booking (session_id);
