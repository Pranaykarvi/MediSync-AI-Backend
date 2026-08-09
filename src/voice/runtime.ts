import { randomBytes } from 'crypto'
import { checkSafetyInterrupt } from './safety'
import {
  sanitizeAssistantOutput,
  validateAdvisoryCloser,
  validateEmergencyDiagnosticLanguage,
} from './outputGuard'
import { getPersonaConfig } from './personas'
import { generatePersonaTurn } from './providers/openaiVoiceProvider'
import { executeVoiceTool } from './toolHandlers'
import type {
  AgentTurn,
  SessionContext,
  TranscriptChunk,
  TranscriptEntry,
  VoicePersonaConfig,
  VoiceSessionRecord,
} from './types'

/**
 * Structured-turn contract for the server-side LLM turn generator. Appended to
 * the persona prompt ONLY on this path — the Ultravox call gets the pure
 * persona prompt, since Ultravox speaks free text and calls selectedTools.
 */
const JSON_TURN_FORMAT =
  '\n\nRESPONSE FORMAT (server turn only): respond in JSON: { "reply": "spoken text", "tools": [{ "name": "toolName", "args": {} }] }. Only use tools listed under TOOLS AVAILABLE.'

export class VoiceAgentRuntime {
  async onTranscriptChunk(
    persona: VoicePersonaConfig,
    session: VoiceSessionRecord,
    chunk: TranscriptChunk,
    ctx: SessionContext
  ): Promise<{ turn: AgentTurn; transcript: TranscriptEntry[]; session: VoiceSessionRecord }> {
    const interrupt = this.checkSafetyInterrupt(chunk, ctx.channel)
    const transcript = [...session.transcript]

    if (chunk.text.trim()) {
      transcript.push({
        speaker: chunk.speaker === 'assistant' ? 'assistant' : 'user',
        text: chunk.text.trim(),
        at: new Date().toISOString(),
      })
    }

    if (interrupt) {
      const escalationText =
        interrupt.action === 'escalate_phone'
          ? 'I am connecting you to a clinician immediately. Please stay on the line.'
          : 'I have flagged this as urgent. A clinician will be alerted right away. Please seek emergency care if symptoms worsen.'

      transcript.push({ speaker: 'system', text: escalationText, at: new Date().toISOString() })

      return {
        turn: {
          assistantText: escalationText,
          toolCalls: [],
          escalated: true,
          escalationReason: interrupt.reason,
          sessionStatus: 'escalated',
        },
        transcript,
        session: {
          ...session,
          transcript,
          status: 'escalated',
          escalationReason: interrupt.reason,
          endedAt: new Date().toISOString(),
        },
      }
    }

    if (chunk.speaker !== 'user' || !chunk.text.trim()) {
      return {
        turn: {
          assistantText: '',
          toolCalls: [],
          escalated: false,
          sessionStatus: session.status,
        },
        transcript,
        session: { ...session, transcript },
      }
    }

    const llmTurn = await generatePersonaTurn(
      persona.systemPrompt + JSON_TURN_FORMAT + String(session.metadata.memoryContext ?? ''),
      transcript,
      chunk.text
    )
    // Layered output guards (Task B): banned-phrase sanitize → emergency
    // diagnostic-language catch (patient-facing) → advisory closer (doctor_line).
    let assistantText = sanitizeAssistantOutput(llmTurn.reply, persona.id)
    assistantText = validateEmergencyDiagnosticLanguage(assistantText, persona.id)
    assistantText = validateAdvisoryCloser(assistantText, persona.id)
    const toolCalls: AgentTurn['toolCalls'] = []
    let updatedSession: VoiceSessionRecord = { ...session, transcript }

    for (const call of llmTurn.tools) {
      const toolName = call.name as AgentTurn['toolCalls'][number]['tool']
      try {
        const { result, sessionPatch } = await executeVoiceTool(
          persona.id,
          toolName,
          call.args ?? {},
          ctx,
          updatedSession
        )
        toolCalls.push({ tool: toolName, args: { ...call.args, result } })
        if (sessionPatch) {
          updatedSession = { ...updatedSession, ...sessionPatch, transcript }
        }
      } catch (error) {
        toolCalls.push({
          tool: toolName,
          args: { error: error instanceof Error ? error.message : String(error) },
        })
      }
    }

    transcript.push({ speaker: 'assistant', text: assistantText, at: new Date().toISOString() })
    updatedSession = { ...updatedSession, transcript }

    return {
      turn: {
        assistantText,
        toolCalls,
        escalated: false,
        sessionStatus: updatedSession.status,
      },
      transcript,
      session: updatedSession,
    }
  }

  checkSafetyInterrupt(chunk: TranscriptChunk, channel: SessionContext['channel']) {
    return checkSafetyInterrupt(chunk, channel)
  }

  startSession(personaId: string, ctx: SessionContext): VoiceSessionRecord {
    const persona = getPersonaConfig(personaId)
    return {
      id: ctx.sessionId,
      accessToken: randomBytes(24).toString('hex'),
      persona: persona.id,
      channel: persona.channel,
      organizationId: ctx.organizationId,
      patientId: ctx.patientId,
      caseId: ctx.caseId,
      transcript: [],
      metadata: {},
      status: 'in_progress',
      startedAt: new Date().toISOString(),
    }
  }
}

export const voiceAgentRuntime = new VoiceAgentRuntime()
