/** Split text into ~500-800 token chunks (approx 4 chars/token). */
export function chunkText(
  text: string,
  maxChars = 2500,
  overlap = 200
): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (!normalized) return []

  const chunks: string[] = []
  let start = 0
  while (start < normalized.length) {
    const end = Math.min(start + maxChars, normalized.length)
    chunks.push(normalized.slice(start, end).trim())
    if (end >= normalized.length) break
    start = Math.max(0, end - overlap)
  }
  return chunks.filter(Boolean)
}
