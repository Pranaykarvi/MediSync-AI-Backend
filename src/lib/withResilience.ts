import { logger } from './logger'

interface ResilienceOptions<T> {
  timeoutMs?: number
  retries?: number
  fallback: T
  /** Unique key for circuit-breaker state (e.g. 'openai', 'pubmed', 'pinecone') */
  circuitKey?: string
}

interface CircuitState {
  failures: number
  lastFailureAt: number
}

const CIRCUIT_THRESHOLD = 5
const CIRCUIT_RESET_MS = 60_000

/** Process-level circuit-breaker state. Resets on server restart. */
class CircuitBreaker {
  private readonly state = new Map<string, CircuitState>()

  isOpen(key: string): boolean {
    const s = this.state.get(key)
    if (!s || s.failures < CIRCUIT_THRESHOLD) return false
    if (Date.now() - s.lastFailureAt >= CIRCUIT_RESET_MS) {
      this.state.delete(key)
      return false
    }
    return true
  }

  recordFailure(key: string): void {
    const s = this.state.get(key) ?? { failures: 0, lastFailureAt: 0 }
    this.state.set(key, { failures: s.failures + 1, lastFailureAt: Date.now() })
  }

  recordSuccess(key: string): void {
    this.state.delete(key)
  }
}

export const circuit = new CircuitBreaker()

/**
 * Wraps an async call with timeout, retry, and circuit-breaker semantics.
 * On any failure the `fallback` value is returned so the pipeline never hard-crashes
 * due to a degraded third-party service.
 */
export async function withResilience<T>(
  fn: () => Promise<T>,
  options: ResilienceOptions<T>
): Promise<T> {
  const { timeoutMs = 10_000, retries = 2, fallback, circuitKey } = options

  if (circuitKey && circuit.isOpen(circuitKey)) {
    logger.warn('withResilience: circuit open, returning fallback', { circuitKey })
    return fallback
  }

  let lastError: unknown
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const result = await Promise.race([
        fn(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`Timeout after ${timeoutMs}ms`)), timeoutMs)
        ),
      ])
      if (circuitKey) circuit.recordSuccess(circuitKey)
      return result
    } catch (error) {
      lastError = error
      if (circuitKey) circuit.recordFailure(circuitKey)
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 200 * 2 ** attempt))
      }
    }
  }

  logger.warn('withResilience: all attempts failed, returning fallback', {
    circuitKey,
    error: lastError instanceof Error ? lastError.message : String(lastError),
  })
  return fallback
}

/**
 * Same timeout / retry / circuit-breaker semantics as withResilience, but
 * PROPAGATES the final error instead of swallowing it into a fallback value.
 * Use for calls where silent degradation is unacceptable (e.g. Ultravox call
 * creation must never silently fall back to browser STT).
 */
export async function withResilienceOrThrow<T>(
  fn: () => Promise<T>,
  options: { timeoutMs?: number; retries?: number; circuitKey?: string } = {}
): Promise<T> {
  const { timeoutMs = 10_000, retries = 2, circuitKey } = options

  if (circuitKey && circuit.isOpen(circuitKey)) {
    throw new Error(`CIRCUIT_OPEN: ${circuitKey} is temporarily unavailable`)
  }

  let lastError: unknown
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const result = await Promise.race([
        fn(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`Timeout after ${timeoutMs}ms`)), timeoutMs)
        ),
      ])
      if (circuitKey) circuit.recordSuccess(circuitKey)
      return result
    } catch (error) {
      lastError = error
      if (circuitKey) circuit.recordFailure(circuitKey)
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 200 * 2 ** attempt))
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}
