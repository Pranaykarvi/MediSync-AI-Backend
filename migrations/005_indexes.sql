-- ============================================================
-- 005_indexes.sql
-- All indexes. Safe to re-run (CREATE INDEX IF NOT EXISTS).
-- ============================================================

-- Patients
CREATE INDEX IF NOT EXISTS idx_patients_abha_id ON patients(abha_id);
CREATE INDEX IF NOT EXISTS idx_patients_name ON patients USING gin(name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_patients_organization ON patients(organization_id);

-- Users
CREATE INDEX IF NOT EXISTS idx_users_clerk_user_id ON users(clerk_user_id);
CREATE INDEX IF NOT EXISTS idx_users_organization ON users(organization_id);

-- Cases
CREATE INDEX IF NOT EXISTS idx_cases_patient_id ON cases(patient_id);
CREATE INDEX IF NOT EXISTS idx_cases_status ON cases(status);
CREATE INDEX IF NOT EXISTS idx_cases_triage ON cases(triage_level);
CREATE INDEX IF NOT EXISTS idx_cases_pipeline_status ON cases(pipeline_status);
CREATE INDEX IF NOT EXISTS idx_cases_assigned_doctor ON cases(assigned_doctor_id);
CREATE INDEX IF NOT EXISTS idx_cases_organization ON cases(organization_id);
CREATE INDEX IF NOT EXISTS idx_cases_created_at ON cases(created_at DESC);

-- Case notes
CREATE INDEX IF NOT EXISTS idx_case_notes_case_id ON case_notes(case_id);

-- Uploaded documents
CREATE INDEX IF NOT EXISTS idx_uploaded_documents_case_id ON uploaded_documents(case_id);
CREATE INDEX IF NOT EXISTS idx_uploaded_documents_patient_id ON uploaded_documents(patient_id);

-- Vitals
CREATE INDEX IF NOT EXISTS idx_vitals_patient_id ON vitals(patient_id);
CREATE INDEX IF NOT EXISTS idx_vitals_case_id ON vitals(case_id);
CREATE INDEX IF NOT EXISTS idx_vitals_recorded_at ON vitals(recorded_at DESC);

-- Lab results
CREATE INDEX IF NOT EXISTS idx_lab_results_patient_id ON lab_results(patient_id);
CREATE INDEX IF NOT EXISTS idx_lab_results_case_id ON lab_results(case_id);

-- Agent outputs
CREATE INDEX IF NOT EXISTS idx_agent_outputs_case_id ON agent_outputs(case_id);
CREATE INDEX IF NOT EXISTS idx_agent_outputs_agent_id ON agent_outputs(agent_id);
CREATE INDEX IF NOT EXISTS idx_agent_outputs_status ON agent_outputs(status);

-- Diagnosis candidates
CREATE INDEX IF NOT EXISTS idx_diagnosis_candidates_case_id ON diagnosis_candidates(case_id);
CREATE INDEX IF NOT EXISTS idx_diagnosis_candidates_rank ON diagnosis_candidates(case_id, rank);

-- Risk scores / conflicts
CREATE INDEX IF NOT EXISTS idx_risk_scores_case_id ON risk_scores(case_id);
CREATE INDEX IF NOT EXISTS idx_agent_conflicts_case_id ON agent_conflicts(case_id);

-- Alerts
CREATE INDEX IF NOT EXISTS idx_alerts_case_id ON alerts(case_id);
CREATE INDEX IF NOT EXISTS idx_alerts_patient_id ON alerts(patient_id);
CREATE INDEX IF NOT EXISTS idx_alerts_severity ON alerts(severity);
CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status);
CREATE INDEX IF NOT EXISTS idx_alerts_triggered_at ON alerts(triggered_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_organization ON alerts(organization_id);

-- Prescriptions
CREATE INDEX IF NOT EXISTS idx_prescriptions_case_id ON prescriptions(case_id);
CREATE INDEX IF NOT EXISTS idx_prescriptions_patient_id ON prescriptions(patient_id);
CREATE INDEX IF NOT EXISTS idx_prescriptions_doctor_id ON prescriptions(doctor_id);
CREATE INDEX IF NOT EXISTS idx_prescriptions_status ON prescriptions(status);

-- Telemedicine
CREATE INDEX IF NOT EXISTS idx_telemedicine_sessions_patient_id ON telemedicine_sessions(patient_id);
CREATE INDEX IF NOT EXISTS idx_telemedicine_sessions_doctor_id ON telemedicine_sessions(doctor_id);
CREATE INDEX IF NOT EXISTS idx_telemedicine_sessions_status ON telemedicine_sessions(status);
CREATE INDEX IF NOT EXISTS idx_telemedicine_sessions_scheduled_at ON telemedicine_sessions(scheduled_at);

-- Community health
CREATE INDEX IF NOT EXISTS idx_community_patients_village ON community_patients(village);
CREATE INDEX IF NOT EXISTS idx_community_visits_status ON community_health_visits(status);
CREATE INDEX IF NOT EXISTS idx_community_visits_scheduled ON community_health_visits(scheduled_at);
CREATE INDEX IF NOT EXISTS idx_community_referrals_status ON community_health_referrals(status);

-- Operations
CREATE INDEX IF NOT EXISTS idx_beds_organization ON beds(organization_id);
CREATE INDEX IF NOT EXISTS idx_beds_status ON beds(status);
CREATE INDEX IF NOT EXISTS idx_ot_schedule_status ON ot_schedule(status);
CREATE INDEX IF NOT EXISTS idx_ot_schedule_start ON ot_schedule(scheduled_start);
CREATE INDEX IF NOT EXISTS idx_pharmacy_organization ON pharmacy_inventory(organization_id);

-- Audit log
CREATE INDEX IF NOT EXISTS idx_audit_log_actor_id ON audit_log(actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_action_type ON audit_log(action_type);
CREATE INDEX IF NOT EXISTS idx_audit_log_entity_id ON audit_log(entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_organization ON audit_log(organization_id);

-- Research exports
CREATE INDEX IF NOT EXISTS idx_research_exports_status ON research_exports(status);
CREATE INDEX IF NOT EXISTS idx_research_exports_requested_by ON research_exports(requested_by);
