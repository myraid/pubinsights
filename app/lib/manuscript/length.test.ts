import { describe, it, expect } from 'vitest'
import { WORDS_PER_PAGE, MAX_BOOK_WORDS, pagesToWords, normalizeBookWords, chapterBaseline } from './length'

describe('pagesToWords', () => {
  it('converts printed pages to words', () => {
    expect(pagesToWords(100)).toBe(100 * WORDS_PER_PAGE)
  })
  it('returns undefined for missing or non-positive pages', () => {
    expect(pagesToWords(undefined)).toBeUndefined()
    expect(pagesToWords(0)).toBeUndefined()
    expect(pagesToWords(-5)).toBeUndefined()
    expect(pagesToWords(Number.NaN)).toBeUndefined()
  })
})

describe('normalizeBookWords', () => {
  it('rounds a valid target', () => {
    expect(normalizeBookWords(30000.4)).toBe(30000)
  })
  it('caps the target at MAX_BOOK_WORDS', () => {
    expect(normalizeBookWords(1_000_000)).toBe(MAX_BOOK_WORDS)
  })
  it('returns null for anything that is not a positive finite number', () => {
    expect(normalizeBookWords(undefined)).toBeNull()
    expect(normalizeBookWords(null)).toBeNull()
    expect(normalizeBookWords('30000')).toBeNull()
    expect(normalizeBookWords(0)).toBeNull()
    expect(normalizeBookWords(-1)).toBeNull()
    expect(normalizeBookWords(Number.POSITIVE_INFINITY)).toBeNull()
  })
})

describe('chapterBaseline', () => {
  const fallback = 2500

  it('uses the per-chapter fallback when no book target is set', () => {
    expect(chapterBaseline({ totalChapters: 9, chapterNumber: 4, wordsSoFar: 9000, fallback })).toBe(2500)
  })

  it('splits the book target evenly before anything is written', () => {
    expect(chapterBaseline({ bookTargetWords: 30000, totalChapters: 10, chapterNumber: 1, wordsSoFar: 0, fallback })).toBe(3000)
  })

  it('spreads the remaining budget over the remaining chapters', () => {
    // 30,000 target, 2 of 10 chapters written at 4,000 total -> 26,000 over 8 chapters
    expect(chapterBaseline({ bookTargetWords: 30000, totalChapters: 10, chapterNumber: 3, wordsSoFar: 4000, fallback })).toBe(3250)
  })

  it('shrinks later chapters after earlier ones ran long', () => {
    // 30,000 target, 5 of 10 written at 20,000 -> 10,000 over 5 chapters
    expect(chapterBaseline({ bookTargetWords: 30000, totalChapters: 10, chapterNumber: 6, wordsSoFar: 20000, fallback })).toBe(2000)
  })

  it('never drops below half the even split, even when the budget is spent', () => {
    expect(chapterBaseline({ bookTargetWords: 30000, totalChapters: 10, chapterNumber: 10, wordsSoFar: 32000, fallback })).toBe(1500)
  })

  it('never rises above 1.5x the even split', () => {
    expect(chapterBaseline({ bookTargetWords: 30000, totalChapters: 10, chapterNumber: 10, wordsSoFar: 0, fallback })).toBe(4500)
  })
})
