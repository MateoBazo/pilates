-- Contraseña para ingresar. El código por correo YA NO inicia sesión: solo verifica el correo
-- (al registrarse) y permite crear o restablecer la contraseña. ADR-0003 (revisado).

alter table app_user add column password_hash text;

-- Los registros pendientes son transitorios (10 min): se descartan los que no traen contraseña.
delete from pending_registration;
alter table pending_registration add column password_hash text not null;

-- Propósitos de un código: verificar el correo al registrarse, o restablecer la contraseña.
delete from otp_challenge where purpose = 'login';
alter table otp_challenge drop constraint otp_challenge_purpose_check;
alter table otp_challenge alter column purpose drop default;
alter table otp_challenge add constraint otp_challenge_purpose_check check (purpose in ('register', 'reset'));

-- Los fallos de contraseña cuentan en su propio presupuesto (por email y por IP).
alter table auth_attempt drop constraint auth_attempt_kind_check;
alter table auth_attempt add constraint auth_attempt_kind_check
  check (kind in ('request', 'verify_fail', 'login_fail'));
