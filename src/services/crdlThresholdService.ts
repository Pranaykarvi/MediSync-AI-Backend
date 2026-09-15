// Adaptive per-organisation RDS debate threshold (CRDL).
//
// Replaces the hardcoded MACS-Dx debate threshold (τ = 0.35, calibrated on the
// DDXPlus synthetic benchmark) with a per-org threshold that self-calibrates to
// the (1 - target_flag_rate) percentile of the org's recent Reasoning Divergence
// Scores, holding the debate rate near a configurable target (default 10%).
//
// Uses the shared service-role Supabase client (getSupabase — bypasses RLS for
// internal service operations, per repo convention). Schema (migration 018):
//   organizations.rds_threshold / _calibrated_at / _n_cases / _target_flag_rate
//   cases.rds_score / debate_triggered / threshold_used / agents_completed
//   view org_rds_stats (per-org aggregates, keyed by organization_id)

import { getSupabase } from '../config/supabase'
import { logger } from '../lib/logger'

// ── Constants ─────────────────────────────────────────
const DEFAULT_THRESHOLD = 0.35
const CALIBRATION_MIN_CASES = 50
const CALIBRATION_WINDOW = 200
const RECALIBRATE_EVERY = 50
const THRESHOLD_MIN = 0.2
const THRESHOLD_MAX = 0.95
const TARGET_FLAG_RATE_MIN = 0.01
const TARGET_FLAG_RATE_MAX = 0.5
const DEFAULT_TARGET_FLAG_RATE = 0.1

// ── Types ─────────────────────────────────────────────
export interface ThresholdConfig {
  orgId: string
  threshold: number
  isCalibrated: boolean
  nCases: number
  calibratedAt: string | null
  targetFlagRate: number
  currentDebateRate: number | null
  meanRds: number | null
}

export interface DebateDecision {
  shouldDebate: boolean
  thresholdUsed: number
  isCalibrated: boolean
}

interface OrgThresholdRow {
  rds_threshold: number
  rds_threshold_n_cases: number
  rds_threshold_calibrated_at: string | null
  rds_threshold_target_flag_rate: number
}

interface RdsScoreRow {
  rds_score: number
}

// ── Internal helpers ──────────────────────────────────

/**
 * Conformal selection: τ = (1 - targetFlagRate) empirical quantile of the RDS
 * scores, clamped to [THRESHOLD_MIN, THRESHOLD_MAX]. Distribution-free — this is
 * the same rule used offline in the research calibration notebook.
 */
function selectThreshold(scores: number[], targetFlagRate: number): number {
  const sorted = [...scores].sort((a, b) => a - b)
  const idx = Math.floor(sorted.length * (1 - targetFlagRate))
  const raw = sorted[Math.min(idx, sorted.length - 1)]
  return Math.max(THRESHOLD_MIN, Math.min(THRESHOLD_MAX, raw))
}

/** Fetch the most recent RDS scores for an org (calibration window). */
async function fetchRecentRdsScores(orgId: string): Promise<number[] | null> {
  const db = getSupabase()
  if (!db) return null
  const { data, error } = await db
    .from('cases')
    .select('rds_score')
    .eq('organization_id', orgId)
    .not('rds_score', 'is', null)
    .order('created_at', { ascending: false })
    .limit(CALIBRATION_WINDOW)
  if (error || !data) {
    if (error) logger.warn('[CRDL] fetchRecentRdsScores failed', { orgId, error: error.message })
    return null
  }
  return (data as RdsScoreRow[]).map((c) => c.rds_score)
}

/** Persist a freshly-computed threshold on the organisation row. */
async function persistThreshold(orgId: string, threshold: number, nCases: number): Promise<void> {
  const db = getSupabase()
  if (!db) return
  const { error } = await db
    .from('organizations')
    .update({
      rds_threshold: threshold,
      rds_threshold_calibrated_at: new Date().toISOString(),
      rds_threshold_n_cases: nCases,
    })
    .eq('id', orgId)
  if (error) logger.error('[CRDL] persistThreshold failed', { orgId, error: error.message })
}

// ── 1. getDebateThreshold ─────────────────────────────
/**
 * Get the active RDS threshold for an org.
 * Returns 0.35 (DDXPlus default) until the org has 50+ calibrated cases.
 */
export async function getDebateThreshold(orgId: string): Promise<number> {
  const db = getSupabase()
  if (!db) return DEFAULT_THRESHOLD

  const { data, error } = await db
    .from('organizations')
    .select('rds_threshold, rds_threshold_n_cases')
    .eq('id', orgId)
    .single()

  if (error || !data) {
    logger.warn('[CRDL] Cannot fetch threshold', { orgId, error: error?.message })
    return DEFAULT_THRESHOLD
  }

  const row = data as Pick<OrgThresholdRow, 'rds_threshold' | 'rds_threshold_n_cases'>
  return row.rds_threshold_n_cases >= CALIBRATION_MIN_CASES ? row.rds_threshold : DEFAULT_THRESHOLD
}

// ── 2. shouldTriggerDebate ────────────────────────────
/**
 * Main decision function. Replaces hardcoded rdsScore > 0.35 comparisons.
 * Falls back to the 0.35 default if the org is uncalibrated or unreadable.
 */
export async function shouldTriggerDebate(rdsScore: number, orgId: string): Promise<DebateDecision> {
  const db = getSupabase()
  if (!db) {
    return { shouldDebate: rdsScore > DEFAULT_THRESHOLD, thresholdUsed: DEFAULT_THRESHOLD, isCalibrated: false }
  }

  const { data } = await db
    .from('organizations')
    .select('rds_threshold, rds_threshold_n_cases')
    .eq('id', orgId)
    .single()

  const row = (data ?? null) as Pick<OrgThresholdRow, 'rds_threshold' | 'rds_threshold_n_cases'> | null
  const isCalibrated = (row?.rds_threshold_n_cases ?? 0) >= CALIBRATION_MIN_CASES
  const threshold = isCalibrated ? row?.rds_threshold ?? DEFAULT_THRESHOLD : DEFAULT_THRESHOLD

  return { shouldDebate: rdsScore > threshold, thresholdUsed: threshold, isCalibrated }
}

// ── 3. saveRDSAndRecalibrate ──────────────────────────
/**
 * Save the RDS score for a completed case and kick off a recalibration check.
 * Call after every diagnosis. Fire-and-forget — never await on the request path.
 */
export async function saveRDSAndRecalibrate(
  caseId: string,
  orgId: string,
  rdsScore: number,
  debateTriggered: boolean,
  thresholdUsed: number,
  agentsCompleted: number
): Promise<void> {
  const db = getSupabase()
  if (!db) {
    logger.warn('[CRDL] saveRDSAndRecalibrate skipped: Supabase not configured', { caseId, orgId })
    return
  }

  const { error } = await db
    .from('cases')
    .update({
      rds_score: rdsScore,
      debate_triggered: debateTriggered,
      threshold_used: thresholdUsed,
      agents_completed: agentsCompleted,
    })
    .eq('id', caseId)
    .eq('organization_id', orgId) // org-scope safety guard

  if (error) {
    logger.error('[CRDL] Failed to save RDS for case', { caseId, orgId, error: error.message })
    return
  }

  // Non-blocking recalibration check.
  recalibrateIfNeeded(orgId).catch((err) =>
    logger.error('[CRDL] Recalibration error', {
      orgId,
      error: err instanceof Error ? err.message : String(err),
    })
  )
}

// ── 4. recalibrateIfNeeded ────────────────────────────
/**
 * Recalibrate the threshold via conformal prediction every RECALIBRATE_EVERY
 * cases once the org has at least CALIBRATION_MIN_CASES RDS-bearing cases.
 * τ = (1 - targetFlagRate) percentile of the recent window, clamped.
 */
export async function recalibrateIfNeeded(orgId: string): Promise<void> {
  const db = getSupabase()
  if (!db) return

  const { count } = await db
    .from('cases')
    .select('*', { count: 'exact', head: true })
    .eq('organization_id', orgId)
    .not('rds_score', 'is', null)

  const n = count ?? 0
  if (n < CALIBRATION_MIN_CASES || n % RECALIBRATE_EVERY !== 0) return

  const { data: org } = await db
    .from('organizations')
    .select('rds_threshold_target_flag_rate')
    .eq('id', orgId)
    .single()

  const targetFlagRate =
    (org as Pick<OrgThresholdRow, 'rds_threshold_target_flag_rate'> | null)?.rds_threshold_target_flag_rate ??
    DEFAULT_TARGET_FLAG_RATE

  const scores = await fetchRecentRdsScores(orgId)
  if (!scores || scores.length < CALIBRATION_MIN_CASES) return

  const newThreshold = selectThreshold(scores, targetFlagRate)
  await persistThreshold(orgId, newThreshold, scores.length)

  logger.info('[CRDL] Calibrated', {
    orgId,
    threshold: Number(newThreshold.toFixed(3)),
    nCases: scores.length,
    targetFlagRate,
  })
}

// ── 5. getThresholdConfig ─────────────────────────────
/**
 * Full config for the admin dashboard card. Returns null if the org is unknown.
 */
export async function getThresholdConfig(orgId: string): Promise<ThresholdConfig | null> {
  const db = getSupabase()
  if (!db) return null

  const { data: org } = await db
    .from('organizations')
    .select(
      'rds_threshold, rds_threshold_calibrated_at, rds_threshold_n_cases, rds_threshold_target_flag_rate'
    )
    .eq('id', orgId)
    .single()

  if (!org) return null
  const row = org as OrgThresholdRow

  const { data: stats } = await db
    .from('org_rds_stats')
    .select('debate_rate, mean_rds')
    .eq('organization_id', orgId)
    .single()

  const statsRow = (stats ?? null) as { debate_rate: number | null; mean_rds: number | null } | null

  return {
    orgId,
    threshold: row.rds_threshold,
    isCalibrated: row.rds_threshold_n_cases >= CALIBRATION_MIN_CASES,
    nCases: row.rds_threshold_n_cases,
    calibratedAt: row.rds_threshold_calibrated_at,
    targetFlagRate: row.rds_threshold_target_flag_rate,
    currentDebateRate: statsRow?.debate_rate ?? null,
    meanRds: statsRow?.mean_rds ?? null,
  }
}

// ── 6. setTargetFlagRate ──────────────────────────────
/**
 * Enterprise: admin sets a custom target flag rate and immediately recalibrates
 * against the current window using the new target.
 */
export async function setTargetFlagRate(orgId: string, targetFlagRate: number): Promise<void> {
  if (targetFlagRate < TARGET_FLAG_RATE_MIN || targetFlagRate > TARGET_FLAG_RATE_MAX) {
    throw new Error(`targetFlagRate must be between ${TARGET_FLAG_RATE_MIN} and ${TARGET_FLAG_RATE_MAX}`)
  }

  const db = getSupabase()
  if (!db) throw new Error('Supabase not configured')

  const { error } = await db
    .from('organizations')
    .update({ rds_threshold_target_flag_rate: targetFlagRate })
    .eq('id', orgId)
  if (error) throw new Error(error.message)

  // Force immediate recalibration with the new target.
  const scores = await fetchRecentRdsScores(orgId)
  if (!scores || scores.length < CALIBRATION_MIN_CASES) return

  const newThreshold = selectThreshold(scores, targetFlagRate)
  await persistThreshold(orgId, newThreshold, scores.length)

  logger.info('[CRDL] Recalibrated on target change', {
    orgId,
    threshold: Number(newThreshold.toFixed(3)),
    nCases: scores.length,
    targetFlagRate,
  })
}
