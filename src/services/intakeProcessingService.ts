import { openai, MODELS } from '../config/openai'
import { repository } from '../db/repository'
import { requireOrganizationId } from '../lib/requireOrganizationId'
import { withResilience } from '../lib/withResilience'
import { logger } from '../lib/logger'
import * as healthRecordService from './healthRecordService'
import type { TranscriptEntry } from '../voice/types'

export interface SuggestedDoctor {
  doctorId: string
  doctorName: string
  specialty: string
  score: number
  matchReason: string
}

interface VoiceSessionRow {
  id: string
  persona?: string
  organizationId?: string
  patientId?: string
  caseId?: string
  transcript?: TranscriptEntry[]
}

function transcriptToText(transcript: TranscriptEntry[] | undefined): string {
  return (transcript ?? [])
    .map((t) => `${t.speaker}: ${t.text}`)
    .join('\n')
}

/**
 * Post-call processing for completed Aarogya intake sessions: summarize the
 * conversation, extract structured clinical data, write the intake_call
 * health record event, and close out the reception queue row. Fired from the
 * Ultravox webhook / intake completion paths — always fire-and-forget.
 */
export async function processCompletedIntakeCall(voiceSessionId: string): Promise<void> {
  const sessionRaw = await repository.getVoiceSessionByIdSystem(voiceSessionId)
  if (!sessionRaw || typeof sessionRaw !== 'object') {
    logger.error('Cannot process intake call — session not found', { voiceSessionId })
    return
  }
  const session = sessionRaw as VoiceSessionRow

  if (session.persona !== 'patient_intake') return

  const transcriptText = transcriptToText(session.transcript)
  if (transcriptText.length < 50) {
    logger.warn('Intake session has no meaningful transcript', { voiceSessionId })
    // Still close the queue row so the dashboard doesn't show a ghost call
    await repository
      .updateReceptionQueueBySession(voiceSessionId, {
        status: 'completed',
        callEndedAt: new Date().toISOString(),
      })
      .catch(() => undefined)
    return
  }

  const extractedData = await extractClinicalData(transcriptText)
  const summary = await generateSummary(transcriptText, extractedData)

  await repository.updateVoiceSession(voiceSessionId, {
    conversationSummary: summary,
    extractedClinicalData: extractedData,
  })

  if (session.patientId && session.organizationId) {
    try {
      const eventId = await healthRecordService.createEvent({
        patientId: session.patientId,
        organizationId: session.organizationId,
        eventType: 'intake_call',
        summary: `Intake call with Aarogya: ${summary}`,
        clinicalData: extractedData,
        voiceSessionId,
        caseId: session.caseId,
        recordedBy: 'aarogya',
      })
      await repository.updateVoiceSession(voiceSessionId, { healthRecordEventId: eventId })
    } catch (err) {
      logger.warn('Health record event failed: intake_call', {
        voiceSessionId,
        err: err instanceof Error ? err.message : String(err),
      })
    }
  }

  const symptoms = Array.isArray(extractedData.symptoms)
    ? (extractedData.symptoms as unknown[]).map(String)
    : []
  const medications = Array.isArray(extractedData.currentMedications)
    ? (extractedData.currentMedications as unknown[]).map(String)
    : []

  await repository
    .updateReceptionQueueBySession(voiceSessionId, {
      status: 'completed',
      callEndedAt: new Date().toISOString(),
      liveTranscript: transcriptText,
      chiefComplaint:
        typeof extractedData.chiefComplaint === 'string' ? extractedData.chiefComplaint : undefined,
      extractedSymptoms: symptoms,
      extractedMedications: medications,
    })
    .catch((err) =>
      logger.warn('Failed to close reception queue row', {
        voiceSessionId,
        err: err instanceof Error ? err.message : String(err),
      })
    )

  logger.info('Intake call processed successfully', {
    voiceSessionId,
    hasExtractedData: Object.keys(extractedData).length > 0,
  })
}

export async function extractClinicalData(
  transcript: string
): Promise<Record<string, unknown>> {
  if (!openai) return {}
  const client = openai
  try {
    const response = await withResilience(
      () =>
        client.chat.completions.create({
          model: MODELS.chat,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content: `You are a clinical data extraction specialist.
Extract structured clinical information from this patient intake conversation.
Return ONLY valid JSON with no additional text.

Extract these fields if mentioned (omit fields not mentioned):
{
  "chiefComplaint": "string — main reason for the call in patient's own words",
  "symptoms": ["array of symptoms mentioned"],
  "symptomDuration": "how long they have had the symptoms",
  "symptomSeverity": "mild/moderate/severe if mentioned",
  "currentMedications": ["array of medications currently taking"],
  "allergies": ["array of allergies mentioned"],
  "pastHistory": "relevant past medical history mentioned",
  "familyHistory": "relevant family history mentioned",
  "urgencySignals": ["any phrases suggesting urgency"],
  "patientLanguage": "language patient primarily spoke in",
  "patientName": "if mentioned",
  "estimatedAge": "if mentioned or calculable",
  "abhaId": "if mentioned"
}`,
            },
            {
              role: 'user',
              content: `Extract clinical data from this intake conversation:\n\n${transcript.slice(0, 6000)}`,
            },
          ],
        }),
      { timeoutMs: 20_000, retries: 1, circuitKey: 'openai', fallback: null }
    )

    const content = response?.choices[0]?.message?.content ?? '{}'
    const cleaned = content.replace(/```json|```/g, '').trim()
    return JSON.parse(cleaned) as Record<string, unknown>
  } catch (err) {
    logger.warn('Clinical data extraction failed — returning empty', {
      err: err instanceof Error ? err.message : String(err),
    })
    return {}
  }
}

export async function generateSummary(
  transcript: string,
  extractedData: Record<string, unknown>
): Promise<string> {
  const fallback =
    typeof extractedData.chiefComplaint === 'string'
      ? extractedData.chiefComplaint
      : 'Intake call completed'
  if (!openai) return fallback
  const client = openai
  try {
    const response = await withResilience(
      () =>
        client.chat.completions.create({
          model: MODELS.chat,
          temperature: 0.2,
          max_tokens: 200,
          messages: [
            {
              role: 'system',
              content: `Summarize this patient intake call in 2-3 sentences for a doctor.
Be clinical and factual. Include: chief complaint, duration, key symptoms, and any urgency flags.
Do not include patient name or contact details.`,
            },
            {
              role: 'user',
              content: `Transcript:\n${transcript.slice(0, 4000)}\n\nExtracted data:\n${JSON.stringify(extractedData)}`,
            },
          ],
        }),
      { timeoutMs: 20_000, retries: 1, circuitKey: 'openai', fallback: null }
    )

    return response?.choices[0]?.message?.content ?? fallback
  } catch (err) {
    logger.warn('Summary generation failed', {
      err: err instanceof Error ? err.message : String(err),
    })
    return fallback
  }
}

interface OrgMemberRow {
  clerkUserId?: string
  name?: string
  specialization?: string
  role?: string
  status?: string
}

export async function suggestDoctors(
  organizationId: string,
  extractedData: Record<string, unknown>
): Promise<SuggestedDoctor[]> {
  const orgId = requireOrganizationId(organizationId)
  const members = (await repository.listOrganizationMembers(orgId)) as OrgMemberRow[]
  const doctors = members.filter(
    (m) => String(m.role ?? '') === 'doctor' && String(m.status ?? '') === 'active'
  )
  if (doctors.length === 0) return []

  const symptoms = Array.isArray(extractedData.symptoms)
    ? (extractedData.symptoms as unknown[]).map(String)
    : []
  const chiefComplaint = String(extractedData.chiefComplaint ?? '')
  const urgencySignals = Array.isArray(extractedData.urgencySignals)
    ? (extractedData.urgencySignals as unknown[]).map(String)
    : []

  const unrankedFallback = (): SuggestedDoctor[] =>
    doctors.slice(0, 3).map((d) => ({
      doctorId: String(d.clerkUserId ?? ''),
      doctorName: String(d.name ?? 'Doctor'),
      specialty: d.specialization ?? 'General Medicine',
      score: 50,
      matchReason: 'Available for consultation',
    }))

  if (!openai) return unrankedFallback()
  const client = openai

  try {
    const response = await withResilience(
      () =>
        client.chat.completions.create({
          model: MODELS.chat,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content: `You are a medical triage assistant.
Given a patient's symptoms and available doctors, rank the doctors by suitability.
Return ONLY JSON of the shape {"rankings": [{"doctorId": "clerk_user_id", "score": 0-100, "matchReason": "one sentence why"}]} with no additional text.
Rank all doctors provided. Score 0-100.`,
            },
            {
              role: 'user',
              content: `Chief complaint: ${chiefComplaint}
Symptoms: ${symptoms.join(', ')}
Urgency signals: ${urgencySignals.join(', ')}

Available doctors:
${doctors.map((d) => `- ID: ${d.clerkUserId}, Name: ${d.name}, Specialty: ${d.specialization ?? 'General Medicine'}`).join('\n')}

Rank these doctors for this patient.`,
            },
          ],
        }),
      { timeoutMs: 15_000, retries: 1, circuitKey: 'openai', fallback: null }
    )

    const content = response?.choices[0]?.message?.content ?? '{}'
    const cleaned = content.replace(/```json|```/g, '').trim()
    const parsed = JSON.parse(cleaned) as {
      rankings?: Array<{ doctorId: string; score: number; matchReason: string }>
    }
    const rankings = Array.isArray(parsed.rankings) ? parsed.rankings : []
    if (rankings.length === 0) return unrankedFallback()

    return rankings
      .map((r) => {
        const doctor = doctors.find((d) => d.clerkUserId === r.doctorId)
        return doctor
          ? {
              doctorId: r.doctorId,
              doctorName: String(doctor.name ?? 'Doctor'),
              specialty: doctor.specialization ?? 'General Medicine',
              score: Number(r.score) || 0,
              matchReason: r.matchReason,
            }
          : null
      })
      .filter((d): d is SuggestedDoctor => d !== null)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
  } catch (err) {
    logger.warn('Doctor suggestion failed — returning all doctors unranked', {
      err: err instanceof Error ? err.message : String(err),
    })
    return unrankedFallback()
  }
}
