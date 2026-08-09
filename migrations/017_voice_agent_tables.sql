-- ============================================================
-- Migration 017: Voice agent capability tables
-- Backs the upgraded Aarogya / Doctor Line / Setu / Scribe tools:
-- voice-ordered labs, appointment waitlist + callbacks, patient
-- feedback, clinical risk scores, and reusable SOAP templates.
-- Run after 016 in the Supabase SQL editor.
-- ============================================================

-- Lab orders created by Doctor Line voice
CREATE TABLE IF NOT EXISTS lab_orders (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id),
  patient_id UUID REFERENCES patients(id),
  ordered_by TEXT NOT NULL,
  ordered_via TEXT NOT NULL DEFAULT 'doctor_line',
  tests JSONB NOT NULL DEFAULT '[]',
  priority TEXT NOT NULL DEFAULT 'routine'
    CHECK (priority IN ('stat', 'urgent', 'routine')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'collected', 'processing',
                      'resulted', 'cancelled')),
  notes TEXT,
  ordered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expected_by TIMESTAMPTZ,
  resulted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Appointment waitlist
CREATE TABLE IF NOT EXISTS appointment_waitlist (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  patient_id UUID REFERENCES patients(id),
  patient_name TEXT NOT NULL,
  patient_phone TEXT NOT NULL,
  specialty TEXT NOT NULL,
  preferred_doctor_id TEXT,
  urgency TEXT NOT NULL DEFAULT 'routine',
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notified_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'offered', 'booked', 'expired')),
  notes TEXT
);

-- Patient feedback collected by Setu
CREATE TABLE IF NOT EXISTS patient_feedback (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  patient_id UUID REFERENCES patients(id),
  appointment_id UUID,
  doctor_id TEXT,
  rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  would_recommend BOOLEAN,
  feedback_text TEXT,
  collected_via TEXT DEFAULT 'setu',
  collected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by_admin BOOLEAN NOT NULL DEFAULT FALSE
);

-- Clinical risk scores calculated by Doctor Line
CREATE TABLE IF NOT EXISTS clinical_scores (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id),
  score_type TEXT NOT NULL,
  score_value NUMERIC NOT NULL,
  interpretation TEXT,
  components JSONB NOT NULL DEFAULT '{}',
  calculated_by TEXT NOT NULL DEFAULT 'doctor_line',
  calculated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- SOAP note templates
CREATE TABLE IF NOT EXISTS soap_templates (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID REFERENCES organizations(id),
  template_name TEXT NOT NULL,
  specialty TEXT,
  condition TEXT,
  template_content JSONB NOT NULL,
  is_system_template BOOLEAN NOT NULL DEFAULT FALSE,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Insert default SOAP templates
INSERT INTO soap_templates (template_name, specialty, condition,
  template_content, is_system_template) VALUES
('URTI', 'General Medicine', 'Upper Respiratory Tract Infection',
  '{"subjective": "Patient presents with [duration] history of fever, sore throat, and runny nose.", "objective": "Vitals: [BP] | [HR] | Temp [T] | SpO2 [O2]. Throat: erythematous. No exudate. Cervical lymphadenopathy: [yes/no].", "assessment": "Upper Respiratory Tract Infection (URTI) — ICD-11: CA0F", "plan": "1. Paracetamol 500mg BD PRN fever. 2. Rest and hydration. 3. Steam inhalation. 4. Review if no improvement in 5 days."}',
  TRUE),
('Hypertension Follow-up', 'Internal Medicine', 'Hypertension',
  '{"subjective": "Patient with known hypertension on [medications] presents for follow-up. Compliance: [good/poor]. Symptoms: [none/list].", "objective": "BP: [sys]/[dia] mmHg. HR: [rate]. Weight: [kg].", "assessment": "Essential Hypertension — ICD-11: BA00", "plan": "Continue current medications. Target BP < 130/80. Review lipid profile. Lifestyle counseling."}',
  TRUE),
('Diabetes Follow-up', 'Internal Medicine', 'Type 2 Diabetes',
  '{"subjective": "Known T2DM on [medications]. Last HbA1c: [value]. Compliance: [good/poor]. Symptoms of hypo/hyperglycemia: [none/list].", "objective": "Weight: [kg]. FBS/PPBS: [values]. Foot exam: [normal/abnormal].", "assessment": "Type 2 Diabetes Mellitus — ICD-11: 5A11", "plan": "HbA1c target < 7%. Review medications. Foot care education. Eye exam if not done in last year."}',
  TRUE),
('Acute Gastroenteritis', 'General Medicine', 'Acute Gastroenteritis',
  '{"subjective": "Patient presents with [duration] of loose stools and vomiting. Frequency: [n]/day. Blood/mucus: [yes/no]. Oral intake: [adequate/poor].", "objective": "Vitals: [BP] | [HR] | Temp [T]. Hydration: [adequate/mild/moderate/severe dehydration]. Abdomen: soft, [tender/non-tender].", "assessment": "Acute Gastroenteritis — ICD-11: 1A40", "plan": "1. ORS. 2. Zinc. 3. Antiemetic PRN. 4. Return if unable to keep fluids down or blood in stool."}',
  TRUE),
('Community-Acquired Pneumonia', 'Internal Medicine', 'Pneumonia',
  '{"subjective": "Patient presents with [duration] of cough, fever, and breathlessness. Sputum: [colour].", "objective": "Vitals: [BP] | [HR] | RR [rr] | Temp [T] | SpO2 [O2]. Chest: [crepitations/bronchial breathing] over [zone]. CURB-65: [score].", "assessment": "Community-Acquired Pneumonia — ICD-11: CA40", "plan": "1. Empirical antibiotics per CURB-65. 2. CXR. 3. CBC, CRP. 4. Admit if CURB-65 >= 2."}',
  TRUE),
('Dengue Fever', 'General Medicine', 'Dengue Fever',
  '{"subjective": "Patient presents with [duration] of high fever, headache, retro-orbital pain, myalgia. Bleeding manifestations: [none/list]. Warning signs: [none/list].", "objective": "Vitals: [BP] | [HR] | Temp [T]. Tourniquet test: [pos/neg]. Platelets: [value]. Hct: [value]. NS1/IgM: [result].", "assessment": "Dengue Fever — ICD-11: 1D20", "plan": "1. Maintenance fluids, monitor for warning signs. 2. Serial CBC. 3. Paracetamol for fever (avoid NSAIDs). 4. Admit if warning signs or platelets falling."}',
  TRUE),
('NSTEMI / ACS', 'Cardiology', 'Acute Coronary Syndrome',
  '{"subjective": "Patient presents with [duration] of chest pain — [character], radiating to [site]. Associated: [diaphoresis/dyspnoea/nausea]. Risk factors: [list].", "objective": "Vitals: [BP] | [HR] | SpO2 [O2]. ECG: [findings]. Troponin: [value]. TIMI score: [score].", "assessment": "NSTEMI / Acute Coronary Syndrome — ICD-11: BA41", "plan": "1. Dual antiplatelet + anticoagulation per protocol. 2. Serial troponin + ECG. 3. Cardiology referral. 4. Early invasive strategy if TIMI >= 3."}',
  TRUE),
('Malaria', 'General Medicine', 'Malaria',
  '{"subjective": "Patient presents with [duration] of fever with chills and rigors, [pattern]. Travel/endemic area: [yes/no].", "objective": "Vitals: [BP] | [HR] | Temp [T]. Pallor: [yes/no]. Spleen: [palpable/not]. Malaria RDT/smear: [result].", "assessment": "Malaria — ICD-11: 1F40", "plan": "1. Antimalarials per species and national protocol. 2. CBC, LFT, RFT, glucose. 3. Monitor for severe malaria features. 4. Admit if severe."}',
  TRUE),
('Antenatal Visit', 'Obstetrics & Gynecology', 'Antenatal Care',
  '{"subjective": "[G_P_L_A] at [weeks] weeks POG. Complaints: [none/list]. Fetal movements: [present/reduced].", "objective": "BP: [sys]/[dia]. Weight: [kg]. Fundal height: [cm]. FHS: [bpm]. Urine albumin/sugar: [result].", "assessment": "Antenatal visit — [weeks] weeks, [low/high] risk", "plan": "1. Continue iron/folic acid/calcium. 2. Routine investigations as per schedule. 3. TT/Tdap as due. 4. Next visit in [interval]. Report if bleeding, severe headache, or reduced fetal movements."}',
  TRUE),
('Viral Fever', 'General Medicine', 'Viral Fever',
  '{"subjective": "Patient presents with [duration] of fever, body ache, and [associated symptoms]. No localizing symptoms.", "objective": "Vitals: [BP] | [HR] | Temp [T] | SpO2 [O2]. Systemic examination unremarkable.", "assessment": "Viral Fever — ICD-11: 1D4Z", "plan": "1. Paracetamol for fever. 2. Adequate hydration and rest. 3. CBC if fever > 3 days. 4. Review if fever persists beyond 5 days or warning signs appear."}',
  TRUE);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_lab_orders_case
  ON lab_orders(case_id);
CREATE INDEX IF NOT EXISTS idx_lab_orders_org
  ON lab_orders(organization_id);
CREATE INDEX IF NOT EXISTS idx_waitlist_org_specialty
  ON appointment_waitlist(organization_id, specialty, status);
CREATE INDEX IF NOT EXISTS idx_feedback_org
  ON patient_feedback(organization_id, collected_at DESC);
CREATE INDEX IF NOT EXISTS idx_clinical_scores_case
  ON clinical_scores(case_id);
CREATE INDEX IF NOT EXISTS idx_soap_templates_lookup
  ON soap_templates(organization_id, template_name);
