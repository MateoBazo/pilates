-- Verificación de correo antes de crear la cuenta y protección contra fuerza bruta lenta.

-- Un usuario existe en app_user solo con el correo ya verificado (clientes) o tras su primer ingreso (equipo).
alter table app_user add column email_verified_at timestamptz;

alter table otp_challenge
  add column purpose text not null default 'login' check (purpose in ('login', 'register'));

-- Registro pendiente: los datos NO crean cuenta hasta que se pruebe el control del correo.
-- Un nuevo intento sobre el mismo email reemplaza al anterior (el último gana).
create table pending_registration (
  email      text primary key,
  full_name  text not null check (length(trim(full_name)) > 0),
  phone      text not null,
  consent_at timestamptz not null,
  expires_at timestamptz not null,
  created_at timestamptz not null
);

-- Registro de pedidos y fallos, por email e IP, para los límites acumulados.
create table auth_attempt (
  id    bigint generated always as identity primary key,
  kind  text not null check (kind in ('request', 'verify_fail')),
  email text not null,
  ip    text,
  at    timestamptz not null
);
create index auth_attempt_email_idx on auth_attempt (kind, email, at desc);
create index auth_attempt_ip_idx on auth_attempt (kind, ip, at desc) where ip is not null;
