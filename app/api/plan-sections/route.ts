import { NextRequest, NextResponse } from 'next/server'
import { adminDb } from '@/app/lib/firebase/admin'
import { FieldValue } from 'firebase-admin/firestore'
import { planSections } from '@/app/lib/agents/section-planner-agent'
import { DEFAULT_TARGET_WORDS_PER_CHAPTER } from '@/app/types/firebase'
import { checkAndIncrementUsage, checkChapterAccess, refundUsage } from '@/app/lib/billing/usage'
import { requireUser } from '@/app/lib/auth/require-user'
import { chapterBaseline, normalizeBookWords } from '@/app/lib/manuscript/length'

export const maxDuration = 60

function normalizeSubsections(raw: unknown): { title: string; description: string }[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((s): s is { title?: unknown; description?: unknown } => !!s && typeof s === 'object')
    .map((s) => ({
      title: typeof s.title === 'string' ? s.title : '',
      description: typeof s.description === 'string' ? s.description : '',
    }))
    .filter((s) => s.title || s.description)
}

export async function POST(request: NextRequest) {
  let refund: (() => Promise<void>) | undefined
  try {
    const uid = await requireUser(request)
    if (uid instanceof NextResponse) return uid

    const { projectId, manuscriptId, chapterId } = await request.json()

    if (!projectId || !manuscriptId || !chapterId) {
      return NextResponse.json(
        { error: 'Missing required fields: projectId, manuscriptId, chapterId' },
        { status: 400 }
      )
    }

    // Verify ownership
    const projectDoc = await adminDb.doc(`projects/${projectId}`).get()
    if (!projectDoc.exists || projectDoc.data()!.userId !== uid) {
      return NextResponse.json({ error: 'Project not found or access denied' }, { status: 403 })
    }

    const basePath = `projects/${projectId}/manuscripts/${manuscriptId}`

    // Read manuscript
    const msDoc = await adminDb.doc(basePath).get()
    if (!msDoc.exists) {
      return NextResponse.json({ error: 'Manuscript not found' }, { status: 404 })
    }
    const ms = msDoc.data()!

    // Read chapter
    const chapDoc = await adminDb.doc(`${basePath}/chapters/${chapterId}`).get()
    if (!chapDoc.exists) {
      return NextResponse.json({ error: 'Chapter not found' }, { status: 404 })
    }
    const chap = chapDoc.data()!

    // Check chapter access (tier gate)
    const chapterAccess = await checkChapterAccess(uid, chap.chapterNumber)
    if (!chapterAccess.allowed) {
      return NextResponse.json({ error: chapterAccess.reason, tier: chapterAccess.tier }, { status: 403 })
    }

    // Check if sections already exist
    if (chap.sectionPlan && chap.sectionPlan.length > 0) {
      return NextResponse.json(
        { error: 'Section plan already exists for this chapter. Delete existing sections first.' },
        { status: 409 }
      )
    }

    // Cross-chapter enforcement: chapter N requires chapter N-1 to be 'complete'
    if (chap.chapterNumber > 1) {
      const prevChapSnap = await adminDb
        .collection(`${basePath}/chapters`)
        .where('chapterNumber', '==', chap.chapterNumber - 1)
        .limit(1)
        .get()

      if (!prevChapSnap.empty) {
        const prevChap = prevChapSnap.docs[0].data()
        if (prevChap.status !== 'complete') {
          return NextResponse.json(
            { error: `Chapter ${chap.chapterNumber - 1} must be completed before planning chapter ${chap.chapterNumber}` },
            { status: 409 }
          )
        }
      }
    }

    // Get previous chapter titles
    const allChapsSnap = await adminDb
      .collection(`${basePath}/chapters`)
      .where('chapterNumber', '<', chap.chapterNumber)
      .orderBy('chapterNumber', 'asc')
      .get()
    const previousChapterTitles = allChapsSnap.docs.map(d => d.data().title)
    // Earlier chapters are complete (enforced above), so their word counts are final.
    const wordsSoFar = allChapsSnap.docs.reduce(
      (sum, d) => sum + (typeof d.data().wordCount === 'number' ? d.data().wordCount : 0),
      0
    )
    // What earlier chapters already covered, so the planner can vary exercises and
    // avoid re-assigning the same story or example.
    const earlierSections = allChapsSnap.docs.flatMap(d => {
      const data = d.data()
      const plan = Array.isArray(data.sectionPlan) ? data.sectionPlan : []
      return plan.map((s: { title?: string; outlineContext?: string }) => ({
        chapterNumber: data.chapterNumber as number,
        title: s.title || '',
        brief: s.outlineContext || '',
      }))
    })

    // Get book title and outline
    const bookTitle = ms.outlineSnapshot?.Title || ms.title
    const outlineChapters = ms.outlineSnapshot?.Chapters || []
    const currentOutlineChapter = outlineChapters.find(
      (c: { Chapter: number }) => c.Chapter === chap.chapterNumber
    )
    let outlineSubsections = normalizeSubsections(currentOutlineChapter?.Subsections)
    if (outlineSubsections.length === 0) {
      const outlines = projectDoc.data()?.outlines
      if (Array.isArray(outlines)) {
        for (const outline of outlines) {
          const chapters = outline?.outline?.Chapters
          if (!Array.isArray(chapters)) continue
          const match = chapters.find((c: { Chapter?: number }) => c.Chapter === chap.chapterNumber)
          const fromProject = normalizeSubsections(match?.Subsections)
          if (fromProject.length > 0) {
            outlineSubsections = fromProject
            break
          }
        }
      }
    }

    // Per-chapter word target. With a book-level target the remaining budget is spread
    // over the remaining chapters; otherwise the manuscript's per-chapter setting (default 2500).
    const perChapterSetting =
      typeof ms.targetWordsPerChapter === 'number' && ms.targetWordsPerChapter > 0
        ? ms.targetWordsPerChapter
        : DEFAULT_TARGET_WORDS_PER_CHAPTER
    // Owners can set targetBookWords directly in Firestore, so clamp it here as well.
    const bookTargetWords = normalizeBookWords(ms.targetBookWords) ?? undefined
    const targetChapterWords = chapterBaseline({
      bookTargetWords,
      totalChapters: ms.totalChapters,
      chapterNumber: chap.chapterNumber,
      wordsSoFar,
      fallback: perChapterSetting,
    })

    // Optional author guidance applied to every chapter plan in this manuscript.
    const authorContext: string | undefined =
      typeof ms.aiContext === 'string' && ms.aiContext.trim().length > 0
        ? ms.aiContext.trim()
        : undefined

    // Charge only once every check has passed
    const usageCheck = await checkAndIncrementUsage(uid, 'sections')
    if (!usageCheck.allowed) {
      return NextResponse.json(
        { error: 'usage_limit_exceeded', tier: usageCheck.tier, current: usageCheck.current, limit: usageCheck.limit },
        { status: 429 }
      )
    }
    refund = () => refundUsage(uid, 'sections', usageCheck.monthKey)

    // Call planner agent
    const sections = await planSections({
      bookTitle,
      chapterNumber: chap.chapterNumber,
      chapterTitle: chap.title,
      chapterSummary: chap.outlineContext?.summary || currentOutlineChapter?.Summary || '',
      keyTopics: chap.outlineContext?.keyTopics || currentOutlineChapter?.KeyTopics || [],
      totalChapters: ms.totalChapters,
      previousChapterTitles,
      targetChapterWords,
      bookBudget: bookTargetWords ? { bookTargetWords, wordsSoFar } : undefined,
      earlierSections,
      authorContext,
      outlineSubsections: outlineSubsections.length > 0 ? outlineSubsections : undefined,
    })

    // Create empty section subdocs first (batch commit before chapter update for atomicity)
    const nowMs = { seconds: Math.floor(Date.now() / 1000), nanoseconds: 0 }
    const batch = adminDb.batch()
    const createdSections: { id: string; sectionNumber: number; title: string; status: string; content: string; wordCount: number; outlineContext: string; estimatedWords: number; comments: never[]; revisionCount: number; revisionHistory: never[]; authorNotes: string; aiGenerated: boolean; createdAt: typeof nowMs; updatedAt: typeof nowMs }[] = []

    for (const sec of sections) {
      const secRef = adminDb
        .collection(`${basePath}/chapters/${chapterId}/sections`)
        .doc()
      const secData = {
        sectionNumber: sec.sectionNumber,
        title: sec.title,
        status: 'not_started' as const,
        content: '',
        wordCount: 0,
        outlineContext: sec.outlineContext,
        estimatedWords: sec.estimatedWords,
        comments: [] as never[],
        revisionCount: 0,
        revisionHistory: [] as never[],
        authorNotes: '',
        aiGenerated: false,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }
      batch.set(secRef, secData)
      createdSections.push({
        id: secRef.id,
        sectionNumber: sec.sectionNumber,
        title: sec.title,
        status: 'not_started',
        content: '',
        wordCount: 0,
        outlineContext: sec.outlineContext,
        estimatedWords: sec.estimatedWords,
        comments: [],
        revisionCount: 0,
        revisionHistory: [],
        authorNotes: '',
        aiGenerated: false,
        createdAt: nowMs,
        updatedAt: nowMs,
      })
    }
    await batch.commit()

    // Update chapter doc after batch succeeds
    await adminDb.doc(`${basePath}/chapters/${chapterId}`).update({
      sectionPlan: sections,
      totalSections: sections.length,
      completedSections: 0,
      status: 'writing',
      updatedAt: FieldValue.serverTimestamp(),
    })

    console.log(`[plan-sections] chapter=${chap.chapterNumber} sections=${sections.length}`)

    return NextResponse.json({ sections: createdSections })
  } catch (error) {
    await refund?.().catch((e) => console.error('[usage] refund failed', e))
    const requestId = crypto.randomUUID()
    console.error('[plan-sections]', requestId, error)
    return NextResponse.json(
      { error: 'Failed to plan sections', requestId },
      { status: 500 }
    )
  }
}
