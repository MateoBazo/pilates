-- Quién marcó la asistencia y cuándo (la última marca; corregir un error la reemplaza).
alter table booking
  add column attendance_marked_by text,
  add column attendance_marked_at timestamptz,
  add constraint booking_attendance_audit_ck check (
    (attendance_marked_by is null) = (attendance_marked_at is null)
    and (attendance_marked_by is null or status in ('attended', 'no_show'))
  );
