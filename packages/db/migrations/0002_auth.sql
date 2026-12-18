-- Autenticación y roles (STANDARDS §6.2). Acceso sin contraseña: código OTP por email + sesión opaca.

alter table customer add column consent_at timestamptz;

create table app_user (
  id          uuid primary key default gen_random_uuid(),
  email       text not null check (email = lower(email) and length(email) <= 254),
  full_name   text not null check (length(trim(full_name)) > 0),
  role        text not null check (role in ('owner', 'admin', 'coach', 'front_desk', 'customer')),
  customer_id uuid unique references customer (id),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  -- un usuario es cliente si y solo si está ligado a un registro de cliente
  check ((role = 'customer') = (customer_id is not null))
);
create unique index app_user_email_uq on app_user (email);

-- Códigos de un solo uso. Solo se guarda el hash (HMAC con secreto del servidor), nunca el código.
create table otp_challenge (
  id          uuid primary key,
  -- orden total de emisión: created_at puede empatar; seq nunca
  seq         bigint generated always as identity,
  email       text not null,
  code_hash   text not null,
  expires_at  timestamptz not null,
  attempts    integer not null default 0 check (attempts >= 0),
  consumed_at timestamptz,
  created_at  timestamptz not null
);
create index otp_challenge_email_idx on otp_challenge (email, seq desc);

-- Sesiones opacas. Solo se guarda el hash del token; el token viaja en cookie httpOnly.
create table session (
  id         uuid primary key,
  user_id    uuid not null references app_user (id),
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null
);
create index session_user_idx on session (user_id);
