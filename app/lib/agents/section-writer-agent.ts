import { complete } from '@/app/lib/ai/complete'
import { writerRoute } from '@/app/lib/ai/routes'
import type { WritingContext } from '@/app/lib/context/context-builder'

interface SectionDraft {
  content: string
  wordCount: number
}

function buildSystemPrompt(ctx: WritingContext): string {
  let prompt = `You are a book co-author. Write one section of a non-fiction book. Output ONLY valid HTML using <h3> for subheadings, <p> for paragraphs, <ul>/<ol> for lists. No meta-commentary, no preamble, no "In this section" introductions.`

  if (ctx.styleProfile) {
    const sp = ctx.styleProfile
    prompt += `\n\nMatch this writing style exactly:
- Tone: ${sp.tone}
- Vocabulary: ${sp.vocabulary}
- Sentence structure: ${sp.sentenceStructure}
- Narrative approach: ${sp.narrativeApproach}
- Point of view: ${sp.pointOfView}`
    if (sp.authorOverrides) {
      prompt += `\n- Author overrides: ${sp.authorOverrides}`
    }
  } else {
    prompt += '\n\nStyle: Professional, accessible non-fiction. Balance data and narrative. Avoid jargon.'
  }

  if (ctx.authorContext) {
    prompt += `\n\nAUTHOR CONTEXT (manuscript-level voice, audience, and length — apply these to HOW you write, not WHAT this section covers. This section's target word count already reflects the book's length; follow it over any length stated here):\n${ctx.authorContext}`
  }

  prompt += '\n\nRules:\n- Write ONLY the assigned section. The chapter summary is orientation, not this section\'s assignment.\n- The section\'s "Cover" / outlineContext is the primary coverage instruction. Sibling sections have their own briefs — do not write their content here.\n- Do not include recipes, how-to preparations, or other practical exercises unless THIS section\'s outlineContext explicitly asks for them. Book-wide requests (e.g. recipes spread across the book) belong in the sections whose briefs call for them, not in every section.\n- Be substantive and data-rich. No filler, no jargon padding.\n- Land within about 10% of the target word count, either side. Do not pad to reach it; if the material runs long, tighten rather than overrun.\n- Keep the book\'s central framework present. Where it fits naturally, connect this section to the book\'s core idea (from the title and outline), especially when opening or closing a chapter. Refer to the framework\'s parts with the numbering the outline implies (an introduction or conclusion is not part of a numbered series), and never renumber them.\n- When this section includes an exercise or practice, go straight into it. Do not open with stock setup lines such as finding a quiet place, taking a deep breath, or placing a hand on your chest.\n- Stories: include a story or real-world example only if this section\'s brief names one, or the author supplies one in author notes or comments; otherwise use none. A story the author supplies is used as given. Any other story must be real, well known, and publicly documented. State only what is documented: no invented quotes, private moments, or details, and no invented, composite, or hypothetical people presented as real.\n- If author notes conflict with the outline, follow the author notes for voice; still honor this section\'s unique coverage.\n- Output only HTML. No markdown, no code fences.'

  return prompt
}

function buildUserMessage(ctx: WritingContext): string {
  let msg = `BOOK: "${ctx.bookTitle}"\n\n`

  // Outline (compact)
  msg += 'OUTLINE:\n'
  for (const ch of ctx.fullOutline) {
    msg += `Ch ${ch.chapterNumber}: ${ch.title} — ${ch.summary}\n`
  }

  // Previous chapters
  if (ctx.previousChapters.length > 0) {
    msg += '\nPREVIOUSLY IN THIS BOOK:\n'
    for (const ch of ctx.previousChapters) {
      msg += `Chapter ${ch.chapterNumber} (${ch.title}): ${ch.chapterSummary}\n`
    }
  }

  // Current chapter
  msg += `\nCURRENT CHAPTER ${ctx.currentChapter.number}: "${ctx.currentChapter.title}"`
  msg += `\nChapter through-line (do not treat this as the brief for every section): ${ctx.currentChapter.summary}`
  msg += '\nSection plan (write ONLY your assigned section; sibling briefs are off-limits):'
  for (const s of ctx.currentChapter.sectionPlan) {
    const brief = s.outlineContext ? ` — ${s.outlineContext}` : ''
    msg += `\n  ${s.sectionNumber}. ${s.title} (~${s.estimatedWords} words)${brief}`
  }

  // Previous sections in this chapter
  if (ctx.previousSectionsInChapter.length > 0) {
    msg += '\n\nPREVIOUS SECTIONS IN THIS CHAPTER:'
    for (const s of ctx.previousSectionsInChapter) {
      msg += `\nSection ${s.sectionNumber} (${s.title}): ${s.approvedSummary}`
      if (s.lastParagraph) {
        msg += `\n[Last paragraph]: ${s.lastParagraph}`
      }
    }
  }

  // Current task
  const sec = ctx.currentSection
  msg += `\n\nYOUR TASK: Write Section ${sec.number} only: "${sec.title}"`
  msg += `\nPRIMARY BRIEF (this is what to cover — not the chapter summary, not sibling sections): ${sec.outlineContext}`
  msg += `\nTarget: ${sec.estimatedWords} words`

  if (ctx.previousSectionsInChapter.length > 0) {
    msg += '\nTransition smoothly from the previous section.'
  } else if (ctx.previousChapters.length > 0) {
    msg += '\nOpen with a transition from the previous chapter\'s themes.'
  } else {
    msg += '\nThis is the opening of the book. Hook the reader immediately.'
  }

  if (sec.authorNotes) {
    msg += `\n\nAUTHOR NOTES (voice and emphasis for THIS section — do not use these to import sibling-section topics): ${sec.authorNotes}`
  }

  return msg
}

function countWords(html: string): number {
  const text = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  return text ? text.split(' ').length : 0
}

/** writerModel: the manuscript's selected writer (section.write / section.rewrite). */
export async function generateSectionDraft(ctx: WritingContext, writerModel?: unknown): Promise<SectionDraft> {
  const start = Date.now()

  const res = await complete(writerRoute(writerModel), {
    maxTokens: 16000,
    system: buildSystemPrompt(ctx),
    user: buildUserMessage(ctx),
  })

  const content = res.text
  const wordCount = countWords(content)
  const duration = Date.now() - start

  console.log(`[section-writer] model=${res.model} ch=${ctx.currentChapter.number} sec=${ctx.currentSection.number} words=${wordCount} tokens=${res.inputTokens}+${res.outputTokens} duration=${duration}ms`)

  return { content, wordCount }
}
