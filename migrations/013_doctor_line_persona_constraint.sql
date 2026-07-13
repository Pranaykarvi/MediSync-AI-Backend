-- Extend voice_sessions persona constraint to include doctor_line.
-- The inline CHECK in 010 auto-named as voice_sessions_persona_check; drop and recreate.
alter table voice_sessions drop constraint if exists voice_sessions_persona_check;
alter table voice_sessions add constraint voice_sessions_persona_check
  check (persona in ('patient_intake', 'doctor_dictation', 'appointment_taker', 'doctor_line'));
