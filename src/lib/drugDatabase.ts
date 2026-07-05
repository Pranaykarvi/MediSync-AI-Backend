export type InteractionSeverity = 'critical' | 'moderate' | 'mild'

export interface DrugInteraction {
  drug1: string
  drug2: string
  severity: InteractionSeverity
  description: string
  recommendation: string
}

export interface InteractionCheckResult {
  interactions: DrugInteraction[]
  allergyAlerts: Array<{
    drug: string
    allergy: string
    severity: 'critical'
    description: string
    recommendation: string
  }>
  hasCritical: boolean
}

const DRUG_INTERACTIONS: DrugInteraction[] = [
  {
    drug1: 'warfarin',
    drug2: 'ibuprofen',
    severity: 'critical',
    description: 'Major bleeding risk when anticoagulant combined with NSAID',
    recommendation: 'Avoid NSAIDs; use paracetamol for analgesia',
  },
  {
    drug1: 'warfarin',
    drug2: 'aspirin',
    severity: 'critical',
    description: 'Synergistic antiplatelet and anticoagulant effect increases bleeding',
    recommendation: 'Avoid combination unless specialist-directed with close INR monitoring',
  },
  {
    drug1: 'lisinopril',
    drug2: 'spironolactone',
    severity: 'critical',
    description: 'ACE inhibitor with potassium-sparing diuretic risks hyperkalemia',
    recommendation: 'Monitor serum potassium closely; consider alternative diuretic',
  },
  {
    drug1: 'enalapril',
    drug2: 'amiloride',
    severity: 'critical',
    description: 'Risk of life-threatening hyperkalemia',
    recommendation: 'Avoid combination or monitor potassium every 3–7 days',
  },
  {
    drug1: 'metformin',
    drug2: 'iodinated contrast',
    severity: 'critical',
    description: 'Risk of lactic acidosis with IV contrast in renal impairment',
    recommendation: 'Hold metformin 48 hours before and after contrast; check creatinine',
  },
  {
    drug1: 'chloroquine',
    drug2: 'azithromycin',
    severity: 'critical',
    description: 'Both prolong QT interval — risk of torsades de pointes',
    recommendation: 'Avoid co-prescription; obtain ECG if unavoidable',
  },
  {
    drug1: 'hydroxychloroquine',
    drug2: 'azithromycin',
    severity: 'critical',
    description: 'Additive QT prolongation',
    recommendation: 'Use alternative antibiotic; monitor QTc if required',
  },
  {
    drug1: 'rifampicin',
    drug2: 'oral contraceptive',
    severity: 'moderate',
    description: 'Rifampicin induces CYP enzymes reducing OCP efficacy',
    recommendation: 'Advise additional barrier contraception during and 4 weeks after therapy',
  },
  {
    drug1: 'rifampicin',
    drug2: 'ethinyl estradiol',
    severity: 'moderate',
    description: 'Reduced hormonal contraceptive levels',
    recommendation: 'Use non-hormonal backup contraception',
  },
  {
    drug1: 'ibuprofen',
    drug2: 'pregnancy',
    severity: 'critical',
    description: 'NSAIDs contraindicated in pregnancy — fetal renal toxicity and ductus closure',
    recommendation: 'Use paracetamol only; avoid all NSAIDs after 24 weeks',
  },
  {
    drug1: 'diclofenac',
    drug2: 'pregnancy',
    severity: 'critical',
    description: 'NSAID use in pregnancy risks oligohydramnios and premature ductus closure',
    recommendation: 'Absolutely contraindicated — use paracetamol',
  },
  {
    drug1: 'gentamicin',
    drug2: 'furosemide',
    severity: 'critical',
    description: 'Aminoglycoside with loop diuretic increases ototoxicity and nephrotoxicity',
    recommendation: 'Monitor drug levels; avoid if possible; ensure adequate hydration',
  },
  {
    drug1: 'amikacin',
    drug2: 'frusemide',
    severity: 'critical',
    description: 'Enhanced ototoxicity risk',
    recommendation: 'Use alternative diuretic or monitor audiometry and renal function',
  },
  {
    drug1: 'ciprofloxacin',
    drug2: 'antacid',
    severity: 'moderate',
    description: 'Chelation reduces fluoroquinolone absorption',
    recommendation: 'Separate doses by at least 2 hours before or 6 hours after antacid',
  },
  {
    drug1: 'levofloxacin',
    drug2: 'calcium carbonate',
    severity: 'moderate',
    description: 'Reduced antibiotic bioavailability',
    recommendation: 'Take fluoroquinolone 2 hours before or 6 hours after calcium',
  },
  {
    drug1: 'simvastatin',
    drug2: 'clarithromycin',
    severity: 'critical',
    description: 'CYP3A4 inhibition raises statin levels — rhabdomyolysis risk',
    recommendation: 'Suspend simvastatin during macrolide course or use azithromycin',
  },
  {
    drug1: 'atorvastatin',
    drug2: 'itraconazole',
    severity: 'critical',
    description: 'Marked increase in statin concentration',
    recommendation: 'Use lower statin dose or alternative antifungal',
  },
  {
    drug1: 'methotrexate',
    drug2: 'trimethoprim',
    severity: 'critical',
    description: 'Both antifolate — pancytopenia risk',
    recommendation: 'Avoid combination; monitor CBC if unavoidable',
  },
  {
    drug1: 'phenytoin',
    drug2: 'fluconazole',
    severity: 'moderate',
    description: 'Fluconazole inhibits phenytoin metabolism — toxicity risk',
    recommendation: 'Monitor phenytoin levels and signs of toxicity',
  },
  {
    drug1: 'carbamazepine',
    drug2: 'erythromycin',
    severity: 'moderate',
    description: 'Erythromycin inhibits carbamazepine metabolism',
    recommendation: 'Monitor levels; consider alternative antibiotic',
  },
  {
    drug1: 'lithium',
    drug2: 'ibuprofen',
    severity: 'critical',
    description: 'NSAIDs reduce lithium clearance — toxicity risk',
    recommendation: 'Avoid NSAIDs; monitor lithium levels if co-administered',
  },
  {
    drug1: 'digoxin',
    drug2: 'amiodarone',
    severity: 'moderate',
    description: 'Amiodarone increases digoxin levels',
    recommendation: 'Reduce digoxin dose by 50% and monitor levels',
  },
  {
    drug1: 'sildenafil',
    drug2: 'isosorbide mononitrate',
    severity: 'critical',
    description: 'Profound hypotension with PDE5 inhibitor and nitrate',
    recommendation: 'Absolutely contraindicated — do not co-prescribe',
  },
  {
    drug1: 'clopidogrel',
    drug2: 'omeprazole',
    severity: 'moderate',
    description: 'Omeprazole may reduce clopidogrel activation',
    recommendation: 'Prefer pantoprazole if PPI required',
  },
  {
    drug1: 'theophylline',
    drug2: 'ciprofloxacin',
    severity: 'moderate',
    description: 'Ciprofloxacin inhibits theophylline metabolism',
    recommendation: 'Monitor theophylline levels; reduce dose by 25–50%',
  },
  {
    drug1: 'artemether-lumefantrine',
    drug2: 'efavirenz',
    severity: 'moderate',
    description: 'Reduced antimalarial efficacy with NNRTI co-therapy',
    recommendation: 'Extend ACT course; monitor parasite clearance',
  },
  {
    drug1: 'isoniazid',
    drug2: 'carbamazepine',
    severity: 'moderate',
    description: 'Isoniazid inhibits carbamazepine metabolism',
    recommendation: 'Monitor carbamazepine levels during TB therapy',
  },
  {
    drug1: 'metoclopramide',
    drug2: 'haloperidol',
    severity: 'moderate',
    description: 'Additive extrapyramidal and QT effects',
    recommendation: 'Use alternative antiemetic; monitor for dystonia',
  },
  {
    drug1: 'potassium chloride',
    drug2: 'spironolactone',
    severity: 'critical',
    description: 'Risk of severe hyperkalemia',
    recommendation: 'Avoid routine potassium supplementation; monitor serum K+',
  },
  {
    drug1: 'tramadol',
    drug2: 'fluoxetine',
    severity: 'critical',
    description: 'Serotonin syndrome risk with SSRI and serotonergic analgesic',
    recommendation: 'Avoid combination; use non-serotonergic analgesic',
  },
]

function normalizeDrugName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(tab|cap|inj|syrup|suspension|tablet|capsule|injection)\b/g, '')
    .replace(/\d+\s*(mg|g|ml|mcg|%)/g, '')
    .trim()
}

function drugsMatch(a: string, b: string): boolean {
  const na = normalizeDrugName(a)
  const nb = normalizeDrugName(b)
  return na.includes(nb) || nb.includes(na) || na === nb
}

function isPregnancyContext(meds: string[]): boolean {
  return meds.some((m) => normalizeDrugName(m) === 'pregnancy')
}

export function checkInteractions(
  medications: string[],
  allergies: string[] = [],
  context?: { isPregnant?: boolean }
): InteractionCheckResult {
  const interactions: DrugInteraction[] = []
  const allergyAlerts: InteractionCheckResult['allergyAlerts'] = []

  const medList = [...medications]
  if (context?.isPregnant) {
    medList.push('pregnancy')
  }

  for (const interaction of DRUG_INTERACTIONS) {
    const hasDrug1 = medList.some((m) => drugsMatch(m, interaction.drug1))
    const hasDrug2 = medList.some((m) => drugsMatch(m, interaction.drug2))
    if (hasDrug1 && hasDrug2) {
      interactions.push(interaction)
    }
  }

  for (const med of medications) {
    for (const allergy of allergies) {
      const normalizedMed = normalizeDrugName(med)
      const normalizedAllergy = allergy.toLowerCase()
      if (
        normalizedMed.includes(normalizedAllergy) ||
        normalizedAllergy.includes(normalizedMed) ||
        (normalizedAllergy.includes('penicillin') &&
          (normalizedMed.includes('amoxicillin') || normalizedMed.includes('ampicillin'))) ||
        (normalizedAllergy.includes('sulfa') &&
          (normalizedMed.includes('sulfamethoxazole') || normalizedMed.includes('cotrimoxazole'))) ||
        (normalizedAllergy.includes('nsaid') &&
          (normalizedMed.includes('ibuprofen') ||
            normalizedMed.includes('diclofenac') ||
            normalizedMed.includes('aspirin')))
      ) {
        allergyAlerts.push({
          drug: med,
          allergy,
          severity: 'critical',
          description: `Patient has documented allergy to ${allergy}`,
          recommendation: `Do not prescribe ${med}; select alternative agent`,
        })
      }
    }
  }

  if (context?.isPregnant && !isPregnancyContext(medications)) {
    for (const med of medications) {
      const n = normalizeDrugName(med)
      if (n.includes('ibuprofen') || n.includes('diclofenac') || n.includes('aspirin')) {
        interactions.push({
          drug1: n,
          drug2: 'pregnancy',
          severity: 'critical',
          description: 'NSAID contraindicated in pregnancy',
          recommendation: 'Use paracetamol only',
        })
      }
    }
  }

  return {
    interactions,
    allergyAlerts,
    hasCritical:
      interactions.some((i) => i.severity === 'critical') || allergyAlerts.length > 0,
  }
}
