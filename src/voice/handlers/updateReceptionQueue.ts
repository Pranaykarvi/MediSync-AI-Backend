import { repository } from '../../db/repository'
import { requireOrganizationId } from '../../lib/requireOrganizationId'
import { logger } from '../../lib/logger'
import type { SessionContext } from '../types'

export interface UpdateReceptionQueueInput {
  patientId?: string
  patientName?: string
  chiefComplaint?: string
  urgencyLevel?: 'routine' | 'urgent' | 'critical'
  urgencyReason?: string
  symptoms?: string[]
  medications?: string[]
}

/**
 * Aarogya's silent background tool — keeps the reception dashboard's live
 * queue row current as the patient is identified, the chief complaint is
 * extracted, and urgency is assessed. Never spoken to the patient; failures
 * are swallowed so the conversation is never disturbed.
 */
export async function updateReceptionQueueHandler(
  input: UpdateReceptionQueueInput,
  ctx: SessionContext
): Promise<string> {
  const orgId = requireOrganizationId(ctx.organizationId)

  try {
    await repository.upsertReceptionQueueBySession({
      voiceSessionId: ctx.sessionId,
      organizationId: orgId,
      patientId: input.patientId ?? ctx.patientId,
      patientName: input.patientName,
      chiefComplaint: input.chiefComplaint,
      urgencyLevel: input.urgencyLevel ?? 'routine',
      urgencyReason: input.urgencyReason,
      extractedSymptoms: input.symptoms,
      extractedMedications: input.medications,
      status: 'active',
    })
  } catch (error) {
    logger.warn('Failed to update reception queue', {
      error: error instanceof Error ? error.message : String(error),
      sessionId: ctx.sessionId,
    })
    // Non-fatal — never surface this to the patient
  }

  // Doctor suggestions appear on the dashboard asynchronously once we have
  // enough clinical signal — fire and forget.
  if (input.chiefComplaint || (input.symptoms && input.symptoms.length > 0)) {
    void import('../../services/intakeProcessingService')
      .then(({ suggestDoctors }) =>
        suggestDoctors(orgId, {
          chiefComplaint: input.chiefComplaint,
          symptoms: input.symptoms ?? [],
          urgencySignals: input.urgencyLevel === 'critical' ? ['urgent'] : [],
        })
      )
      .then((suggested) =>
        repository.updateReceptionQueueBySession(ctx.sessionId, {
          suggestedDoctors: suggested,
        })
      )
      .catch((err) =>
        logger.warn('Doctor suggestion update failed', {
          sessionId: ctx.sessionId,
          err: err instanceof Error ? err.message : String(err),
        })
      )
  }

  // This response is never spoken to the patient — silent tool call
  return 'updated'
}
