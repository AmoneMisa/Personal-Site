import {
  buildCandidateShareMeta,
  buildFlatShareMeta,
  buildJobShareMeta,
  findSharedFlat,
} from '../utils/sharePreview'
import {
  findPlatformSharedCandidate,
  findPlatformSharedJob,
} from '../utils/backendPlatformShareLookup'
import { SwrCache } from '../utils/swrCache'
import { renderShareOgPng, type ShareOgCard, type ShareOgKind } from '../utils/shareOgImage'

const FALLBACK: Record<ShareOgKind, ShareOgCard> = {
  quiz: { kind: 'quiz', title: 'Quizzes', description: 'Discover your interests, career and next destination.' },
  site: {
    kind: 'site',
    title: 'WhitesLove',
    description: 'Frontend portfolio, useful services and search tools.',
  },
  job: {
    kind: 'job',
    title: 'Vacancy · Job Finder',
    description: 'Jobs with salary, location and skill details.',
  },
  candidate: {
    kind: 'candidate',
    title: 'Candidate · Hiring Board',
    description: 'Candidate profiles with experience, skills and location.',
  },
  flat: {
    kind: 'flat',
    title: 'Property listing · Flat Finder',
    description: 'Apartment and house listings with detailed filters.',
  },
}

// Rendering takes ~0.2 s of CPU and messengers ask for the same card several
// times in a row, so finished cards are kept (up to ~25 MB) and concurrent
// renders are capped.
const cards = new SwrCache<Buffer>({
  maxEntries: 100,
  freshMs: 60 * 60_000,
  staleMs: 24 * 60 * 60_000,
  maxPending: 8,
})

function queryText(value: unknown, max = 512): string {
  return String(Array.isArray(value) ? value[0] : value || '').trim().slice(0, max)
}

function shareKind(value: unknown): ShareOgKind {
  const kind = queryText(value, 20)
  return kind === 'job' || kind === 'candidate' || kind === 'flat' || kind === 'quiz' ? kind : 'site'
}

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const kind = shareKind(query.kind)
  const id = queryText(query.id)
  const source = queryText(query.source, 80)
  const country = queryText(query.country, 8).toUpperCase()
  let card = FALLBACK[kind]
  if (!id || kind === 'site' || kind === 'quiz') {
    card = { kind, title: queryText(query.title, 150) || card.title, description: queryText(query.description, 210) || card.description }
  }

  if (kind === 'job' && id) {
    const job = await findPlatformSharedJob(id)
    if (job) {
      const meta = buildJobShareMeta(job, id)
      card = { kind, title: meta.title, description: meta.description }
    }
  } else if (kind === 'candidate' && id) {
    const candidate = await findPlatformSharedCandidate(id, false, source, country)
    if (candidate) {
      const meta = buildCandidateShareMeta(candidate, id, source, country)
      card = { kind, title: meta.title, description: meta.description }
    }
  } else if (kind === 'flat' && id) {
    const flat = await findSharedFlat(id, source, country, queryText(query.publicId) === '1')
    if (flat) {
      const meta = buildFlatShareMeta(flat, id, source, country, queryText(query.lang) === 'en' ? '/en/flat-finder' : '/flat-finder')
      card = { kind, title: meta.title, description: meta.description }
    }
  }

  const { data: png } = await cards.get(JSON.stringify([card.kind, card.title, card.description]), async () => {
    const artwork = await useStorage('assets:server').getItemRaw<Uint8Array>('og/ocean.jpg')
    if (!artwork) throw createError({ statusCode: 500, statusMessage: 'Share artwork unavailable' })
    return renderShareOgPng(card, artwork)
  })
  setResponseHeader(event, 'Content-Type', 'image/png')
  setResponseHeader(event, 'Content-Length', png.length)
  setResponseHeader(event, 'Cache-Control', 'public, max-age=300, s-maxage=600, stale-while-revalidate=86400')
  return png
})
