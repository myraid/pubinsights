/** Words on a printed page of a typical trade paperback. */
export const WORDS_PER_PAGE = 300

/** 400 printed pages; well past any book the planner is tuned for. */
export const MAX_BOOK_WORDS = 120000

/**
 * A whole-book word target as stored and used: a positive finite number, rounded and
 * capped at MAX_BOOK_WORDS. Anything else means "no book target" (null).
 */
export function normalizeBookWords(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
  return Math.min(Math.round(value), MAX_BOOK_WORDS)
}

export function pagesToWords(pages: number | undefined): number | undefined {
  if (typeof pages !== 'number' || !Number.isFinite(pages) || pages <= 0) return undefined
  return Math.round(pages * WORDS_PER_PAGE)
}

/**
 * Baseline word target for one chapter. With a book-level target, the words still
 * unwritten are spread over the chapters still to come, so the book converges on
 * its target even when earlier chapters ran long or short. Kept within 0.5x-1.5x of
 * an even split so one runaway chapter cannot starve or bloat the rest.
 */
export function chapterBaseline(params: {
  bookTargetWords?: number
  totalChapters: number
  chapterNumber: number
  wordsSoFar: number
  fallback: number
}): number {
  const { bookTargetWords, totalChapters, chapterNumber, wordsSoFar, fallback } = params
  if (!bookTargetWords || totalChapters < 1) return fallback
  const evenSplit = bookTargetWords / totalChapters
  const chaptersLeft = Math.max(1, totalChapters - chapterNumber + 1)
  const perChapter = (bookTargetWords - wordsSoFar) / chaptersLeft
  return Math.round(Math.min(evenSplit * 1.5, Math.max(evenSplit * 0.5, perChapter)))
}
