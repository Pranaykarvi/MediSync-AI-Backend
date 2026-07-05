// Common ICD-11 codes used in Indian clinical practice
export const COMMON_ICD11_CODES: Record<string, string> = {
  '1D20': 'Dengue fever',
  '1F40.1': 'Malaria due to Plasmodium vivax',
  '1F40.0': 'Malaria due to Plasmodium falciparum',
  '1A07.0': 'Typhoid fever due to Salmonella typhi',
  '1B10.1': 'Pulmonary tuberculosis, confirmed',
  'CA22.0': 'Acute exacerbation of COPD',
  'CA40.0': 'Community-acquired pneumonia',
  'JA24.1': 'Pre-eclampsia, severe',
  '8A80.0': 'Migraine without aura',
  '5A10': 'Type 2 diabetes mellitus',
  'BA00': 'Essential hypertension',
  'BD10.1': 'Heart failure with reduced ejection fraction',
  'CA01.1': 'Acute ST elevation myocardial infarction',
  '1C62': 'HIV disease resulting in infectious or parasitic diseases',
  '2B20': 'Hodgkin lymphoma',
  'LA91.00': 'Iron deficiency anaemia',
  'ME84.2': 'Sepsis',
  '1E50.0': 'Acute hepatitis A',
  'GC08': 'Acute kidney injury',
  '1D47': 'Chikungunya virus disease',
  '1C31': 'Leptospirosis',
  '1C1Z': 'Acute encephalitis syndrome',
  '1A36': 'Cholera',
  '1F54': 'Kala-azar (visceral leishmaniasis)',
  '1D80': 'Scrub typhus',
  '1C17': 'Japanese encephalitis',
  'CA23.0': 'Asthma',
  '5A11': 'Type 1 diabetes mellitus',
  '8B22.0': 'Acute ischaemic stroke',
  'DB98.5': 'Atrial fibrillation',
  '6C40.2': 'Major depressive disorder, single episode',
  'FB81.3': 'Chronic kidney disease, stage 3',
  '2C77': 'Non-Hodgkin lymphoma',
  '1F03': 'Influenza due to identified seasonal influenza virus',
  '1A00': 'Cholera due to Vibrio cholerae 01, biovar cholerae',
  'CA0H.0': 'Acute bronchitis',
  'JA20.0': 'Gestational diabetes mellitus',
  '1D4Z': 'Viral haemorrhagic fever, unspecified',
  '1A90': 'Amoebic dysentery',
  'CA40.1': 'Hospital-acquired pneumonia',
  '8A61.0': 'Epilepsy, generalized',
  '5B81': 'Obesity',
  'CA25.0': 'Pulmonary embolism',
  '1C10': 'Rabies',
  '1A01': 'Cholera due to Vibrio cholerae 01, biovar eltor',
  '1D21': 'Severe dengue',
  '1F42': 'Malaria, unspecified',
  'JA24.0': 'Pre-eclampsia, mild',
  'CA20.0': 'Acute sinusitis',
  '1B11': 'Latent tuberculosis',
  '1A02': 'Cholera, unspecified',
}

const ICD11_CODE_PATTERN = /^[0-9A-Z]+(\.[0-9A-Z]+)*$/i

export function validateICD11Code(code: string): boolean {
  const trimmed = code.trim()
  if (!ICD11_CODE_PATTERN.test(trimmed)) {
    return false
  }
  return trimmed in COMMON_ICD11_CODES || /^[0-9A-Z]+(\.[0-9A-Z]+)*$/i.test(trimmed)
}

export function getICD11Name(code: string): string | null {
  return COMMON_ICD11_CODES[code.trim()] ?? null
}
