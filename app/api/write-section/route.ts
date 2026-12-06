import { NextRequest, NextResponse } from 'next/server'
import { adminDb } from '@/app/lib/firebase/admin'
import { FieldValue } from 'firebase-admin/firestore'
import { ContextBuilder } from '@/app/lib/context/context-builder'
import { generateSectionDraft } from '@/app/lib/agents/section-writer-agent'
import { checkAndIncrementUsage, checkChapterAccess, refundUsage } from '@/app/lib/billing/usage'
import { requireUser } from '@/app/lib/auth/require-user'
import { isLeaseActive } from '@/app/lib/manuscript/lease'

export const maxDuration = 120

export async function POST(request: NextRequest) {
  let refund: (() => Promise<void>) | undefined
  let release: (() => Promise<void>) | undefined
  try {
    const uid = await requireUser(request)
    if (uid instanceof NextResponse) return uid

    const { projectId, manuscriptId, chapterId, sectionId, authorNotes, regenerate } =
      await request.json()

    if (!projectId || !manuscriptId || !chapterId || !sectionId) {
      return NextResponse.json(
        { error: 'Missing required fields: projectId, manuscriptId, chapterId, sectionId' },
        { status: 400 }
      )
    }

    // Verify ownership
    const projectDoc = await adminDb.doc(`projects/${projectId}`).get()
    if (!projectDoc.exists || projectDoc.data()!.userId !== uid) {
      return NextResponse.json({ error: 'Project not found or access denied' }, { status: 403 })
    }

    const basePath = `projects/${projectId}/manuscripts/${manuscriptId}`

    // Check chapter access (tier gate)
    const chapDoc = await adminDb.doc(`${basePath}/chapters/${chapterId}`).get()
    if (!chapDoc.exists) {
      return NextResponse.json({ error: 'Chapter not found' }, { status: 404 })
    }
    const chapterAccess = await checkChapterAccess(uid, chapDoc.data()!.chapterNumber)
    if (!chapterAccess.allowed) {
      return NextResponse.json({ error: chapterAccess.reason, tier: chapterAccess.tier }, { status: 403 })
    }

    const sectionPath = `${basePath}/chapters/${chapterId}/sections/${sectionId}`

    // Read section
    const secDoc = await adminDb.doc(sectionPath).get()
    if (!secDoc.exists) {
      return NextResponse.json({ error: 'Section not found' }, { status: 404 })
    }
    const sec = secDoc.data()!

    // Status checks
    if (sec.status === 'approved') {
      return NextResponse.json(
        { error: 'Cannot write to an approved section. Create a new revision instead.' },
        { status: 409 }
      )
    }
    if (sec.status === 'review' && !regenerate) {
      return NextResponse.json(
        { error: 'Section already has content in review. Set regenerate=true to overwrite.' },
        { status: 409 }
      )
    }
    // Linear flow: section N requires section N-1 to be approved
    if (sec.sectionNumber > 1) {
      const prevSecSnap = await adminDb
        .collection(`${basePath}/chapters/${chapterId}/sections`)
        .where('sectionNumber', '==', sec.sectionNumber - 1)
        .limit(1)
        .get()

      if (!prevSecSnap.empty) {
        const prevSec = prevSecSnap.docs[0].data()
        if (prevSec.status !== 'approved') {
          return NextResponse.json(
            { error: `Section ${sec.sectionNumber - 1} must be approved before writing section ${sec.sectionNumber}` },
            { status: 409 }
          )
        }
      }
    }

    // Claim the section atomically: of two concurrent requests, only one wins.
    // An expired lease (crashed generation) can be claimed again.
    const restoreStatus = sec.content ? 'review' : 'not_started'
    const claimed = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(adminDb.doc(sectionPath))
      const cur = snap.data()
      if (!cur || cur.status === 'approved') return false
      if (isLeaseActive(cur.status, cur.generationStartedAt, Date.now())) return false
      if (cur.status === 'review' && !regenerate) return false
      tx.update(adminDb.doc(sectionPath), {
        status: 'generating',
        generationStartedAt: Date.now(),
        updatedAt: FieldValue.serverTimestamp(),
      })
      return true
    })
    if (!claimed) {
      return NextResponse.json(
        { error: 'Section is currently being generated or is no longer writable. Please wait.' },
        { status: 409 }
      )
    }
    // Every failure path past this point gives the section back
    release = async () => {
      await adminDb.doc(sectionPath).update({
        status: restoreStatus,
        generationStartedAt: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      })
    }

    // Charge only after a successful claim
    const usageResult = await checkAndIncrementUsage(uid, 'sections')
    if (!usageResult.allowed) {
      await release()
      return NextResponse.json(
        {
          error: 'Monthly section generation limit reached',
          tier: usageResult.tier,
          current: usageResult.current,
          limit: usageResult.limit,
        },
        { status: 429 }
      )
    }
    refund = () => refundUsage(uid, 'sections', usageResult.monthKey)

    // If regenerating: save current content to revisionHistory
    if (regenerate && sec.content) {
      const revisionEntry = {
        version: (sec.revisionCount || 0) + 1,
        content: sec.content,
        resolvedComments: [],
        // Firestore rejects serverTimestamp() inside an array, which is where this
        // entry is headed. Same shape plan-sections uses, and what RevisionEntry
        // declares.
        createdAt: { seconds: Math.floor(Date.now() / 1000), nanoseconds: 0 },
      }

      let revisionHistory = sec.revisionHistory || []
      revisionHistory.push(revisionEntry)
      // Cap at 10
      if (revisionHistory.length > 10) {
        revisionHistory = revisionHistory.slice(revisionHistory.length - 10)
      }

      await adminDb.doc(sectionPath).update({
        revisionHistory,
        comments: [],
        updatedAt: FieldValue.serverTimestamp(),
      })
    }

    // Build context
    const ctx = await ContextBuilder.forSectionGeneration(
      projectId,
      manuscriptId,
      chapterId,
      sec.sectionNumber
    )

    // Inject author notes
    if (authorNotes) {
      ctx.currentSection.authorNotes = authorNotes
    }

    // Generate draft
    const { content, wordCount } = await generateSectionDraft(ctx)

    // An empty draft is a failed one, even though it did not throw. Persisting it
    // would strand the section in review with nothing to revise and no way back to
    // generation. Tags are stripped first so markup-only output is caught too.
    if (!content?.replace(/<[^>]*>/g, '').trim()) {
      throw new Error('The model returned an empty draft. Try again, or add author notes for more direction.')
    }

    // Update section
    await adminDb.doc(sectionPath).update({
      content,
      wordCount,
      status: 'review',
      generationStartedAt: FieldValue.delete(),
      aiGenerated: true,
      authorNotes: authorNotes || sec.authorNotes || '',
      revisionCount: regenerate ? (sec.revisionCount || 0) + 1 : 0,
      updatedAt: FieldValue.serverTimestamp(),
    })

    // Check for word count warning
    const estimatedWords = sec.estimatedWords || 1000
    let warning: string | undefined
    if (wordCount < estimatedWords * 0.5) {
      warning = `Generated ${wordCount} words, significantly below the target of ${estimatedWords}. Consider adding author notes for more detail.`
    } else if (wordCount > estimatedWords * 2) {
      warning = `Generated ${wordCount} words, significantly above the target of ${estimatedWords}. The section may need trimming.`
    }

    console.log(`[write-section] section=${sec.sectionNumber} words=${wordCount}`)

    return NextResponse.json({ content, wordCount, ...(warning ? { warning } : {}) })
  } catch (error) {
    await release?.().catch((e) => console.error('[write-section] release failed', e))
    await refund?.().catch((e) => console.error('[usage] refund failed', e))
    console.error('[write-section] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to write section' },
      { status: 500 }
    )
  }
}
