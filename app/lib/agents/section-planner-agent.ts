import anthropic, { SONNET_MODEL, extractJson } from './anthropic-client'

interface PlanSectionsParams {
  bookTitle: string
  chapterNumber: number
  chapterTitle: string
  chapterSummary: string
  keyTopics: string[]
  totalChapters: number
  previousChapterTitles: string[]
  /** Per-chapter word budget. Drives section count and per-section word targets. */
  targetChapterWords: number
  /** Present when the author set a whole-book length; lets the planner see the running total. */
  bookBudget?: { bookTargetWords: number; wordsSoFar: number }
  /** Section plans of the chapters already written, oldest first. */
  earlierSections?: { chapterNumber: number; title: string; brief: string }[]
  /** Manuscript-level voice/audience/length. Must not be treated as each section's coverage brief. */
  authorContext?: string
  /** Unique subsection briefs from the book outline, if the author defined them. */
  outlineSubsections?: { title: string; description: string }[]
}

interface PlannedSection {
  sectionNumber: number
  title: string
  outlineContext: string
  estimatedWords: number
}

const SYSTEM_PROMPT = `You are a book structure expert. You break a single chapter into a small number of focused sections, sized to the chapter's actual substance.

Sizing philosophy:
- The chapter word target is a BASELINE, not a quota. Use judgment based on the chapter's substance.
- Introductory chapters (Chapter 1, or chapters with few key topics) should be LIGHTER — typically 60-80% of baseline. Orient the reader without over-explaining.
- Conclusion chapters should also be LIGHTER — typically 60-85% of baseline. Synthesize, don't pad.
- Middle "meat" chapters with rich subject matter (4+ key topics, complex frameworks, layered arguments) should be FULLER — 100-180% of baseline as needed for real depth.
- Use the number of key topics, the summary's depth, and the chapter's role in the book to gauge length.

Hard limits (do NOT violate):
- HARD CEILING: total chapter words must never exceed 2× the baseline target.
- HARD FLOOR: total chapter words must be at least 50% of the baseline target.
- No section may exceed 1500 words. No section may be below 400 words.

Section count follows from total chapter length:
- Up to 2000 chapter words → 2-3 sections
- 2000-3500 → 3-4 sections
- 3500-5000 → 3-5 sections
- 5000+ → 4-6 sections (only if subject genuinely warrants it)

Other rules:
- Generate the SMALLEST number of sections needed to cover the key topics well.
- Distribute words by topic complexity, not evenly.
- Every key topic must be covered by at least one section.
- First section introduces the chapter's theme. Last section concludes and bridges to what comes next.
- Section titles must be specific and descriptive (e.g., "The Chemistry of Essential Oils" — NOT "Overview" or "Introduction").
- "outlineContext" is 2-3 sentences describing exactly what THIS section should cover. Be concrete.
- Each outlineContext MUST be unique. Do not copy the chapter summary into every section. Do not reuse the same sentences across sections.
- Chapter summary and manuscript author context are NOT the writing brief for every section. Summary is the chapter through-line (tone of the arc). Author context is voice, audience, and length — not a coverage assignment to repeat in each outlineContext.
- Book-wide content requests (recipes, how-tos, exercises, case studies, etc.) must be ALLOCATED: put them only in the section(s) whose unique brief naturally includes that content. Never instruct every section to include the same recipes or how-to blocks.

The book's framework:
- If the book is built around a named framework or series (seven mirrors, five pillars, twelve steps), the first section's outlineContext must say where this chapter sits in it, numbered from the outline. Count only the chapters that belong to the series; an introduction or conclusion is not part of it. The last section's outlineContext should tie the chapter back to the framework.

Exercises and practices:
- Plan exercises, practices, or journaling prompts only when the book's genre or the author context calls for them.
- When they belong, plan at most 1-2 per chapter, each in the one section where it fits, and name its type in that outlineContext (for example: unsent letter, two-column inventory, body scan, guided dialogue, daily observation log).
- Vary the types across the book. Do not repeat a type already used in the EARLIER CHAPTER PLANS unless the author asked for a recurring practice.
- Exception: in a workbook, cookbook, or other practice-based book, the exercises or recipes are the content; plan them as the subject requires.

Stories and real-world examples:
- A story is optional. Assign one only when a specific real person or event would make a section's point clearer than explanation alone. Never assign one to fill a quota; most sections need none.
- Never assign stories in cookbooks, recipe, apothecary or remedy books, workbooks, or other reference and how-to books.
- Only real, well-known, publicly documented stories: a historical figure, a published memoir, a well-documented event. Never invented, composite, or hypothetical people.
- When you assign one, name it in that section's outlineContext (who, what, roughly when), and do not reuse a story already assigned in the EARLIER CHAPTER PLANS.

If the author has provided custom context for voice, length, or audience, weight that ABOVE the length defaults. Do not let it override unique per-section coverage. Exception: when a BOOK LENGTH target is given, it overrides the sizing philosophy, the hard limits above, and any length in the author context; follow the limits stated with it.

Return valid JSON only, no prose, no markdown fences:
{
  "sections": [
    {
      "sectionNumber": 1,
      "title": "Section Title",
      "outlineContext": "2-3 sentences describing what to cover",
      "estimatedWords": 800
    }
  ]
}`

export async function planSections(params: PlanSectionsParams): Promise<PlannedSection[]> {
  const start = Date.now()

  const isFirstChapter = params.chapterNumber === 1
  const isLastChapter = params.chapterNumber === params.totalChapters
  const target = params.targetChapterWords

  // Position cue helps the planner judge whether this is an "intro/conclusion" (lighter)
  // or a "meat of the book" chapter (fuller). Roughly: first ~20% intro, last ~15% conclusion,
  // everything in between is the body.
  const positionRatio = (params.chapterNumber - 1) / Math.max(1, params.totalChapters - 1)
  let positionCue: string
  if (params.bookBudget) {
    // The book budget already sets this chapter's share; position cues would push it off.
    positionCue = 'Size near the baseline; the book length budget already accounts for chapter position. Vary only for this chapter\'s substance.'
  } else if (isFirstChapter) {
    positionCue = 'OPENING — orient the reader; lean lighter than baseline.'
  } else if (isLastChapter) {
    positionCue = 'CLOSING — synthesize and conclude; lean lighter than baseline.'
  } else if (positionRatio < 0.2) {
    positionCue = 'EARLY — still establishing context; lighter side of baseline is fine.'
  } else if (positionRatio > 0.85) {
    positionCue = 'LATE — wrapping up themes; trend toward baseline or below.'
  } else {
    positionCue = 'MIDDLE / "MEAT OF THE BOOK" — this is where depth belongs. Expand beyond baseline if the topic warrants it.'
  }

  // With a book target the chapter must stay close to its share so the book lands on
  // its total; without one, the planner keeps its wider 0.5x-2x room.
  const [minRatio, maxRatio] = params.bookBudget ? [0.75, 1.33] : [0.5, 2]

  let userMessage = `Book: "${params.bookTitle}"
Chapter ${params.chapterNumber} of ${params.totalChapters}: "${params.chapterTitle}"

CHAPTER SUMMARY (through-line for the chapter as a whole — do not copy this into every section's outlineContext):
${params.chapterSummary || 'No summary provided'}

Key Topics (${params.keyTopics.length}):
${params.keyTopics.map((t, i) => `${i + 1}. ${t}`).join('\n')}

Previous chapters: ${params.previousChapterTitles.join(', ') || 'None (this is the first chapter)'}

CHAPTER POSITION: ${positionCue}

BASELINE WORD TARGET: ~${target} words.
Adjust up or down based on the chapter's substance. Hard limits: minimum ${Math.round(target * minRatio)} words, maximum ${Math.round(target * maxRatio)} words.`

  if (params.bookBudget) {
    const { bookTargetWords, wordsSoFar } = params.bookBudget
    const chaptersLeft = params.totalChapters - params.chapterNumber + 1
    userMessage += `\n\nBOOK LENGTH: the author wants about ${bookTargetWords} words in total. ${params.chapterNumber - 1} earlier chapter(s) used ${wordsSoFar} words, leaving about ${Math.max(0, bookTargetWords - wordsSoFar)} words for the remaining ${chaptersLeft} chapter(s), this one included. The baseline above already reflects that; size this chapter so the book lands near its total. This target takes precedence over any length mentioned in the author context.`
  }

  if (params.earlierSections && params.earlierSections.length > 0) {
    userMessage += `\n\nEARLIER CHAPTER PLANS (already written; vary exercise types against these and do not reuse their stories):\n`
    userMessage += params.earlierSections
      .slice(-80)
      .map((s) => `Ch ${s.chapterNumber} — ${s.title}: ${truncateWords(s.brief, 40)}`)
      .join('\n')
  }

  if (isFirstChapter) {
    userMessage += '\n\nThis is the FIRST chapter. The opening section should orient the reader to the book\'s purpose and scope.'
  }
  if (isLastChapter) {
    userMessage += '\n\nThis is the LAST chapter. The closing section should be concluding and forward-looking.'
  }

  if (params.outlineSubsections && params.outlineSubsections.length > 0) {
    userMessage += `\n\nOUTLINE SUBSECTIONS (these are the author's per-section instructions — honor their distinct coverage. You may merge or split only if the word budget requires it, but each section's outlineContext must stay unique and must not fall back to the chapter summary):\n`
    userMessage += params.outlineSubsections
      .map((s, i) => `${i + 1}. ${s.title || 'Untitled'}: ${s.description || 'No description'}`)
      .join('\n')
  }

  if (params.authorContext) {
    userMessage += `\n\nAUTHOR CONTEXT (manuscript-level voice, audience, and length only — not a coverage brief to paste into every section. If it asks for recipes, examples, or other content "across sections," distribute that content to the sections whose unique briefs actually call for it; do not require it in every outlineContext):\n${params.authorContext}`
  }

  const response = await anthropic.messages.create({
    model: SONNET_MODEL,
    max_tokens: 2000,
    temperature: 0.5,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: userMessage }],
  })

  const text = response.content[0].type === 'text' ? response.content[0].text : ''
  const parsed = extractJson<{ sections: PlannedSection[] }>(text)
  const totalEstimated = parsed.sections.reduce((sum, s) => sum + (s.estimatedWords || 0), 0)
  const duration = Date.now() - start

  console.log(
    `[section-planner] chapter=${params.chapterNumber}/${params.totalChapters} sections=${parsed.sections.length} baseline=${target} planned=${totalEstimated} (${Math.round((totalEstimated / target) * 100)}% of baseline) duration=${duration}ms`
  )

  return ensureDistinctOutlineContexts(parsed.sections)
}

function truncateWords(text: string, maxWords: number): string {
  const words = text.split(/\s+/).filter(Boolean)
  return words.length <= maxWords ? words.join(' ') : words.slice(0, maxWords).join(' ') + '...'
}

function ensureDistinctOutlineContexts(sections: PlannedSection[]): PlannedSection[] {
  const seen = new Map<string, number>()
  return sections.map((sec) => {
    const key = (sec.outlineContext || "").trim().toLowerCase()
    const count = seen.get(key) || 0
    seen.set(key, count + 1)
    if (count === 0 || !sec.title) return sec
    const extra = `Focus this section specifically on: ${sec.title}.`
    if ((sec.outlineContext || "").includes(extra)) return sec
    return {
      ...sec,
      outlineContext: `${(sec.outlineContext || "").trim()} ${extra}`.trim(),
    }
  })
}
