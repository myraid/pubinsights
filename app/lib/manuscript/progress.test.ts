import { describe, it, expect } from 'vitest'
import { summarizeProgress, draftChapterContent } from './progress'

const ch = (n: number, status: string, completedSections = 0, totalSections = 3) => ({
  chapterNumber: n, title: `Chapter ${n}`, status, completedSections, totalSections,
})

describe('summarizeProgress', () => {
  it('counts finished chapters and the share of the current one', () => {
    const p = summarizeProgress(
      { status: 'in_progress', totalChapters: 4, completedChapters: 1, totalWordCount: 3000, targetBookWords: 12000 },
      [ch(1, 'complete', 3), ch(2, 'writing', 2), ch(3, 'not_started'), ch(4, 'not_started')]
    )
    expect(p.percent).toBe(42) // (1 + 2/3) / 4
    expect(p.current).toEqual({ chapterNumber: 2, title: 'Chapter 2', completedSections: 2, totalSections: 3 })
    expect(p.wordsWritten).toBe(3000)
    expect(p.targetWords).toBe(12000)
  })

  it('treats a planned chapter with no approvals as current, at 0%', () => {
    const p = summarizeProgress(
      { status: 'in_progress', totalChapters: 2, completedChapters: 0, totalWordCount: 0 },
      [ch(1, 'not_started', 0, 0), ch(2, 'not_started', 0, 0)]
    )
    expect(p.percent).toBe(0)
    expect(p.current?.chapterNumber).toBe(1)
    expect(p.targetWords).toBeNull()
  })

  it('reports a complete book as 100% with no current chapter', () => {
    const p = summarizeProgress(
      { status: 'complete', totalChapters: 2, completedChapters: 2, totalWordCount: 5000 },
      [ch(1, 'complete', 3), ch(2, 'complete', 3)]
    )
    expect(p.percent).toBe(100)
    expect(p.current).toBeNull()
  })

  it('orders chapters by number before picking the current one', () => {
    const p = summarizeProgress(
      { status: 'in_progress', totalChapters: 3, completedChapters: 1, totalWordCount: 100 },
      [ch(3, 'not_started'), ch(2, 'writing', 1), ch(1, 'complete', 3)]
    )
    expect(p.current?.chapterNumber).toBe(2)
  })
})

describe('draftChapterContent', () => {
  const sec = (sectionNumber: number, status: string, content: string) => ({ sectionNumber, status, content })

  it('uses a finished chapter as it is', () => {
    expect(draftChapterContent({ status: 'complete', content: '<p>Done</p>' }, [])).toEqual({ content: '<p>Done</p>', draftNote: null })
  })

  it('joins written sections in order, approved and in review, and notes the draft', () => {
    const out = draftChapterContent({ status: 'writing', content: '' }, [
      sec(2, 'review', '<p>B</p>'),
      sec(1, 'approved', '<p>A</p>'),
      sec(3, 'not_started', ''),
    ])
    expect(out).toEqual({ content: '<p>A</p>\n\n<p>B</p>', draftNote: 'draft, 2 of 3 sections' })
  })

  it('skips a chapter with nothing written', () => {
    expect(draftChapterContent({ status: 'writing', content: '' }, [sec(1, 'generating', '')])).toBeNull()
    expect(draftChapterContent({ status: 'not_started', content: '' }, [])).toBeNull()
  })
})
