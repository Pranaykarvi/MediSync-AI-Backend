import { COMMON_ICD11_CODES, getICD11Name } from '../../lib/icd11'

// Simple deterministic text search over the common ICD-11 code table.
// Ranking:
//   +10  exact (case-insensitive) name match
//   +5   name starts with the query
//   +3   name contains the full query as a substring
//   +1   per query keyword found as a whole word in the name
// Ties are broken by shorter names first (more specific), then code order.

function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1)
}

export function searchIcd11ByText(
  query: string,
  limit = 5,
): Array<{ code: string; name: string; score: number }> {
  const q = query.trim().toLowerCase()
  if (q.length === 0) return []

  const keywords = tokenize(q)
  const scored: Array<{ code: string; name: string; score: number }> = []

  for (const code of Object.keys(COMMON_ICD11_CODES)) {
    const name = getICD11Name(code) ?? COMMON_ICD11_CODES[code]
    const nameLower = name.toLowerCase()

    let score = 0
    if (nameLower === q) score += 10
    if (nameLower.startsWith(q)) score += 5
    if (nameLower.includes(q)) score += 3

    const nameTokens = new Set(tokenize(nameLower))
    for (const kw of keywords) {
      if (nameTokens.has(kw)) score += 1
    }

    if (score > 0) {
      scored.push({ code, name, score })
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    if (a.name.length !== b.name.length) return a.name.length - b.name.length
    return a.code.localeCompare(b.code)
  })

  return scored.slice(0, Math.max(0, limit))
}
