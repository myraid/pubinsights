import { extractJson } from './anthropic-client'
import { complete } from '@/app/lib/ai/complete'
import { ROUTES } from '@/app/lib/ai/routes'

interface ChapterSummaryResult {
  chapterSummary: string
  keyPointsCovered: string[]
}

export async function summarizeChapter(
  chapterTitle: string,
  sectionSummaries: { title: string; summary: string }[]
): Promise<ChapterSummaryResult> {
  const sectionsText = sectionSummaries
    .map(s => `${s.title}: ${s.summary}`)
    .join('\n')

  const { text } = await complete(ROUTES['chapter.summarize'], {
    maxTokens: 2000,
    system: 'Summarize the given book chapter from its section summaries. Return ONLY a valid JSON object (no markdown fences, no prose) with "chapterSummary" (3-5 sentences) and "keyPointsCovered" (array of main topics addressed).',
    user: `Chapter: "${chapterTitle}"\n\nSections:\n${sectionsText}`,
  })
  return extractJson<ChapterSummaryResult>(text)
}
