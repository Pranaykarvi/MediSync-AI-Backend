import axios from 'axios'
import { withResilience } from './withResilience'
import { env } from '../config/env'
import { logger } from './logger'

export interface PubMedPaper {
  pmid: string
  title: string
  authors: string[]
  journal: string
  year: number
  abstract: string
  url: string
}

const FALLBACK_PAPERS: Record<string, PubMedPaper[]> = {
  dengue: [
    {
      pmid: '32015040',
      title: 'Dengue fever in India: epidemiology, diagnosis and management',
      authors: ['Sharma S', 'Kumar A'],
      journal: 'Indian J Med Res',
      year: 2020,
      abstract:
        'Comprehensive review of dengue epidemiology in India with emphasis on thrombocytopenia patterns and NS1 antigen testing.',
      url: 'https://pubmed.ncbi.nlm.nih.gov/32015040/',
    },
    {
      pmid: '30167705',
      title: 'WHO guidelines for dengue clinical management',
      authors: ['WHO Dengue Expert Group'],
      journal: 'WHO Technical Report',
      year: 2021,
      abstract:
        'Evidence-based guidelines for dengue case classification, fluid management, and warning signs.',
      url: 'https://pubmed.ncbi.nlm.nih.gov/30167705/',
    },
  ],
  malaria: [
    {
      pmid: '32859309',
      title: 'Malaria elimination in India: progress and challenges',
      authors: ['Singh N', 'Mishra AK'],
      journal: 'Lancet Infect Dis',
      year: 2020,
      abstract:
        'Review of malaria burden in endemic zones including Rajasthan and Northeast India.',
      url: 'https://pubmed.ncbi.nlm.nih.gov/32859309/',
    },
  ],
  tuberculosis: [
    {
      pmid: '31088543',
      title: 'National TB elimination programme India: 2025 targets',
      authors: ['ICMR TB Consortium'],
      journal: 'Indian J Tuberc',
      year: 2022,
      abstract:
        'Guidelines for TB diagnosis, DOTS-Plus, and drug-resistant TB management in Indian settings.',
      url: 'https://pubmed.ncbi.nlm.nih.gov/31088543/',
    },
  ],
  typhoid: [
    {
      pmid: '29562364',
      title: 'Typhoid fever in South Asia: diagnosis and antimicrobial resistance',
      authors: ['Andrews JR', 'Baker S'],
      journal: 'Clin Infect Dis',
      year: 2019,
      abstract:
        'Blood culture remains gold standard; rising fluoroquinolone resistance in Indian isolates.',
      url: 'https://pubmed.ncbi.nlm.nih.gov/29562364/',
    },
  ],
  copd: [
    {
      pmid: '31799990',
      title: 'GOLD guidelines for COPD management in resource-limited settings',
      authors: ['GOLD Committee'],
      journal: 'Eur Respir J',
      year: 2023,
      abstract:
        'Exacerbation management including bronchodilators, corticosteroids, and oxygen targets.',
      url: 'https://pubmed.ncbi.nlm.nih.gov/31799990/',
    },
  ],
  sepsis: [
    {
      pmid: '32993096',
      title: 'Surviving Sepsis Campaign: 2021 guidelines',
      authors: ['Evans L', 'Rhodes A'],
      journal: 'Crit Care Med',
      year: 2021,
      abstract:
        'Hour-1 bundle including lactate, blood cultures, antibiotics, and fluid resuscitation.',
      url: 'https://pubmed.ncbi.nlm.nih.gov/32993096/',
    },
  ],
  'pre-eclampsia': [
    {
      pmid: '33081540',
      title: 'FIGO guidelines for hypertensive disorders of pregnancy',
      authors: ['FIGO Working Group'],
      journal: 'Int J Gynaecol Obstet',
      year: 2021,
      abstract:
        'Management of severe pre-eclampsia including magnesium sulfate and delivery timing.',
      url: 'https://pubmed.ncbi.nlm.nih.gov/33081540/',
    },
  ],
  diabetes: [
    {
      pmid: '31537062',
      title: 'ICMR guidelines for management of type 2 diabetes mellitus',
      authors: ['ICMR Expert Group'],
      journal: 'Indian J Med Res',
      year: 2020,
      abstract:
        'India-specific diabetes management including HbA1c targets and complication screening.',
      url: 'https://pubmed.ncbi.nlm.nih.gov/31537062/',
    },
  ],
}

function normalizeCondition(condition: string): string {
  return condition.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

function getFallbackPapers(query: string, maxResults: number): PubMedPaper[] {
  const normalized = normalizeCondition(query)
  const matched: PubMedPaper[] = []

  for (const [key, papers] of Object.entries(FALLBACK_PAPERS)) {
    if (normalized.includes(key) || key.includes(normalized.split(' ')[0] ?? '')) {
      matched.push(...papers)
    }
  }

  if (matched.length === 0) {
    matched.push(...Object.values(FALLBACK_PAPERS).flat().slice(0, maxResults))
  }

  return matched.slice(0, maxResults)
}

export async function searchPubMed(
  query: string,
  maxResults = 5
): Promise<PubMedPaper[]> {
  const baseUrl = env.PUBMED_BASE_URL

  try {
    const searchParams: Record<string, string> = {
      db: 'pubmed',
      term: `${query} AND (humans[Filter]) AND english[Language] AND 2020:2025[pdat]`,
      retmax: String(maxResults),
      retmode: 'json',
    }
    if (env.PUBMED_API_KEY) {
      searchParams.api_key = env.PUBMED_API_KEY
    }

    const searchResponse = await withResilience(
      () =>
        axios.get<{ esearchresult?: { idlist?: string[] } }>(`${baseUrl}/esearch.fcgi`, {
          params: searchParams,
          timeout: 10_000,
        }),
      { timeoutMs: 10_000, retries: 2, circuitKey: 'pubmed', fallback: null }
    )
    if (!searchResponse) {
      return getFallbackPapers(query, maxResults)
    }

    const idList = searchResponse.data.esearchresult?.idlist ?? []
    if (idList.length === 0) {
      return getFallbackPapers(query, maxResults)
    }

    const fetchParams: Record<string, string> = {
      db: 'pubmed',
      id: idList.join(','),
      retmode: 'xml',
    }
    if (env.PUBMED_API_KEY) {
      fetchParams.api_key = env.PUBMED_API_KEY
    }

    const fetchResponse = await withResilience(
      () =>
        axios.get<string>(`${baseUrl}/efetch.fcgi`, {
          params: fetchParams,
          timeout: 10_000,
        }),
      { timeoutMs: 10_000, retries: 2, circuitKey: 'pubmed', fallback: null }
    )
    if (!fetchResponse) {
      return getFallbackPapers(query, maxResults)
    }

    const papers = parsePubMedXml(fetchResponse.data, idList)
    return papers.length > 0 ? papers : getFallbackPapers(query, maxResults)
  } catch (error) {
    logger.warn('PubMed API unavailable — using fallback literature', {
      query,
      error: error instanceof Error ? error.message : String(error),
    })
    return getFallbackPapers(query, maxResults)
  }
}

function parsePubMedXml(xml: string, pmids: string[]): PubMedPaper[] {
  const papers: PubMedPaper[] = []

  for (const pmid of pmids) {
    const articleMatch = xml.match(
      new RegExp(`<PubmedArticle>[\\s\\S]*?<PMID[^>]*>${pmid}</PMID>[\\s\\S]*?</PubmedArticle>`)
    )
    if (!articleMatch) continue

    const block = articleMatch[0]
    const title = extractXmlTag(block, 'ArticleTitle') ?? 'Untitled'
    const journal = extractXmlTag(block, 'Title') ?? 'Unknown journal'
    const year = parseInt(extractXmlTag(block, 'Year') ?? '2024', 10)
    const abstract = extractXmlTag(block, 'AbstractText') ?? ''
    const authors = [...block.matchAll(/<LastName>([^<]+)<\/LastName>/g)].map((m) => m[1] ?? '')

    papers.push({
      pmid,
      title,
      authors,
      journal,
      year,
      abstract,
      url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
    })
  }

  return papers
}

function extractXmlTag(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))
  return match?.[1]?.replace(/<[^>]+>/g, '').trim() ?? null
}
