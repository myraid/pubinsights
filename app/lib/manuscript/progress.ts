/** Progress of a manuscript, from its own fields and its chapters. */

interface ProgressManuscript {
  status: string
  totalChapters: number
  completedChapters: number
  totalWordCount: number
  targetBookWords?: number | null
}

interface ProgressChapter {
  chapterNumber: number
  title: string
  status: string
  completedSections?: number
  totalSections?: number
}

export interface ManuscriptProgress {
  /** 0–100: finished chapters plus the approved share of the chapter in progress. */
  percent: number
  /** Words in finished chapters. */
  wordsWritten: number
  targetWords: number | null
  completedChapters: number
  totalChapters: number
  /** The first unfinished chapter, or null when the book is done. */
  current: { chapterNumber: number; title: string; completedSections: number; totalSections: number } | null
}

export function summarizeProgress(ms: ProgressManuscript, chapters: ProgressChapter[]): ManuscriptProgress {
  const ordered = [...chapters].sort((a, b) => a.chapterNumber - b.chapterNumber)
  const next = ms.status === 'complete' ? undefined : ordered.find((c) => c.status !== 'complete')
  const current = next
    ? {
        chapterNumber: next.chapterNumber,
        title: next.title,
        completedSections: next.completedSections ?? 0,
        totalSections: next.totalSections ?? 0,
      }
    : null

  const done = ordered.filter((c) => c.status === 'complete').length
  const partial = current && current.totalSections > 0 ? current.completedSections / current.totalSections : 0
  const total = ms.totalChapters || ordered.length
  const percent = ms.status === 'complete' ? 100 : total > 0 ? Math.round((100 * (done + partial)) / total) : 0

  return {
    percent,
    wordsWritten: ms.totalWordCount ?? 0,
    targetWords: ms.targetBookWords ?? null,
    completedChapters: done,
    totalChapters: total,
    current,
  }
}

interface DraftChapter {
  status: string
  content?: string
}

interface DraftSection {
  sectionNumber: number
  status: string
  content?: string
}

/**
 * What a draft export shows for one chapter. A finished chapter is used as it is.
 * An unfinished one is built from its written sections (approved or in review), in
 * order, with a note for its heading. Null when nothing has been written.
 */
export function draftChapterContent(
  chapter: DraftChapter,
  sections: DraftSection[]
): { content: string; draftNote: string | null } | null {
  if (chapter.status === 'complete' && chapter.content) {
    return { content: chapter.content, draftNote: null }
  }
  const written = [...sections]
    .sort((a, b) => a.sectionNumber - b.sectionNumber)
    .filter((s) => (s.status === 'approved' || s.status === 'review') && s.content)
  if (!written.length) return null
  return {
    content: written.map((s) => s.content).join('\n\n'),
    draftNote: `draft, ${written.length} of ${sections.length} sections`,
  }
}
