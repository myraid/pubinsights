import { extractJson } from './anthropic-client'
import { complete } from '@/app/lib/ai/complete'
import { ROUTES } from '@/app/lib/ai/routes'

interface SectionSummaryResult {
  summary: string
  lastParagraph: string
}

export async function summarizeSection(
  sectionTitle: string,
  content: string
): Promise<SectionSummaryResult> {
  const { text } = await complete(ROUTES['section.summarize'], {
    maxTokens: 2000,
    system: 'Summarize the given book section. Return ONLY a valid JSON object (no markdown fences, no prose) with "summary" (2-3 sentences capturing key points) and "lastParagraph" (the text of the last paragraph, for transition context).',
    user: `Section: "${sectionTitle}"\n\n${content}`,
  })
  return extractJson<SectionSummaryResult>(text)
}
