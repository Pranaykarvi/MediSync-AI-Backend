/**
 * Per-case async mutex.
 *
 * The blackboard is an in-memory Map shared across the Node.js process. Two
 * concurrent pipeline runs for the SAME caseId (e.g. a retrigger firing while
 * the first run is still in flight) could otherwise interleave their
 * blackboard reads/writes and corrupt each other's state. This serializes all
 * work for a given caseId: the second caller waits for the first to finish.
 *
 * Work for DIFFERENT caseIds still runs concurrently.
 */
const caseLocks = new Map<string, Promise<unknown>>()

export async function withCaseLock<T>(caseId: string, fn: () => Promise<T>): Promise<T> {
  const previous = caseLocks.get(caseId) ?? Promise.resolve()

  // Run fn only after the previous holder settles (resolve OR reject), so a
  // failed prior run never deadlocks the next one.
  const run = previous.then(fn, fn)

  // A settle-safe tail used as the lock marker for the next caller to await.
  const marker: Promise<unknown> = run.then(
    () => undefined,
    () => undefined
  )
  caseLocks.set(caseId, marker)

  // Release the map entry once this is the tail, to avoid unbounded growth.
  void marker.then(() => {
    if (caseLocks.get(caseId) === marker) caseLocks.delete(caseId)
  })

  return run
}

/** Test/diagnostic helper: number of caseIds with an outstanding lock chain. */
export function activeCaseLockCount(): number {
  return caseLocks.size
}
