import { NextRequest, NextResponse } from 'next/server'
import { adminDb } from '@/app/lib/firebase/admin'
import { FieldValue } from 'firebase-admin/firestore'
import { ContextBuilder } from '@/app/lib/context/context-builder'
import { reviseSection } from '@/app/lib/agents/revision-agent'
import { checkAndIncrementUsage, checkChapterAccess, refundUsage } from '@/app/lib/billing/usage'
import { stripHighlightMarks } from '@/app/lib/html-marks'
import { requireUser } from '@/app/lib/auth/require-user'
import { isLeaseActive } from '@/app/lib/manuscript/lease'
import { fencedRelease, fencedUpdate } from '@/app/lib/manuscript/fenced'

export const maxDuration = 120

export async function POST(request: NextRequest) {
  let refund: (() => Promise<void>) | undefined
  let release: (() => Promise<void>) | undefined
  try {
    const uid = await requireUser(request)
    if (uid instanceof NextResponse) return uid

    const { projectId, manuscriptId, chapterId, sectionId, comments, content } =
      await request.json()

    if (!projectId || !manuscriptId || !chapterId || !sectionId) {
      return NextResponse.json(
        { error: 'Missing required fields: projectId, manuscriptId, chapterId, sectionId' },
        { status: 400 }
      )
    }

    if (!comments || !Array.isArray(comments) || comments.length === 0) {
      return NextResponse.json(
        { error: 'Comments array is required and must not be empty' },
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

    // Claim the section atomically so a double submit makes one revision and one
    // charge. A `generating` section whose lease expired (crashed run) is claimable
    // too, provided it has content to revise.
    const token = Date.now()
    const claimed = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(adminDb.doc(sectionPath))
      const cur = snap.data()
      if (!cur) return false
      const revisable =
        cur.status === 'review' ||
        (cur.status === 'generating' &&
          !isLeaseActive(cur.status, cur.generationStartedAt, Date.now()) &&
          !!cur.content)
      if (!revisable) return false
      tx.update(adminDb.doc(sectionPath), {
        status: 'generating',
        generationStartedAt: token,
        updatedAt: FieldValue.serverTimestamp(),
      })
      return true
    })
    if (!claimed) {
      return NextResponse.json(
        { error: 'Section must be in "review" status to revise, and not already being processed.' },
        { status: 409 }
      )
    }
    // Every failure path past this point puts the section back in review
    release = async () => {
      await fencedRelease(sectionPath, token, () => 'review')
    }

    // Charge only after a successful claim
    const usageCheck = await checkAndIncrementUsage(uid, 'sections')
    if (!usageCheck.allowed) {
      await release()
      return NextResponse.json(
        { error: 'usage_limit_exceeded', tier: usageCheck.tier, current: usageCheck.current, limit: usageCheck.limit },
        { status: 429 }
      )
    }
    refund = () => refundUsage(uid, 'sections', usageCheck.monthKey)

    // Build context
    const ctx = await ContextBuilder.forRevision(
      projectId,
      manuscriptId,
      chapterId,
      sectionId
    )

    ctx.currentSection.currentContent = stripHighlightMarks(
      typeof content === 'string' ? content : (sec.content || '')
    )
    ctx.currentSection.comments = comments.map(
      (c: { selectedText?: string; authorFeedback?: string }) => ({
        selectedText: c.selectedText || '',
        authorFeedback: c.authorFeedback || '',
      })
    )

    const result = await reviseSection(ctx)
    const cleanedContent = stripHighlightMarks(result.content)

    // Save, only if our claim is still current. History and comments are built from
    // the section as it is now, not the pre-claim read.
    const saved = await fencedUpdate(sectionPath, token, (cur) => ({
      content: cleanedContent,
      wordCount: result.wordCount,
      status: 'review',
      revisionCount: (cur.revisionCount || 0) + 1,
      // Save old content to revisionHistory (cap at 10)
      revisionHistory: [
        ...(cur.revisionHistory || []),
        {
          version: (cur.revisionCount || 0) + 1,
          content: cur.content,
          resolvedComments: comments.map((c: { id?: string }) => c.id).filter(Boolean),
          createdAt: new Date(),
        },
      ].slice(-10),
      // Mark addressed comments as resolved
      comments: (cur.comments || []).map(
        (c: { id?: string; status: string; selectedText: string; authorFeedback: string }) =>
          comments.some(
            (submitted: { selectedText?: string; id?: string }) =>
              submitted.id === c.id || submitted.selectedText === c.selectedText
          )
            ? { ...c, status: 'resolved' }
            : c
      ),
    }))
    if (!saved) {
      await refund?.().catch((e) => console.error('[usage] refund failed', e))
      refund = undefined
      return NextResponse.json(
        { error: 'This section was regenerated by another request.' },
        { status: 409 }
      )
    }

    console.log(`[revise-section] section=${sec.sectionNumber} changes=${result.changesApplied.length}`)

    return NextResponse.json({
      content: cleanedContent,
      wordCount: result.wordCount,
      changesApplied: result.changesApplied,
    })
  } catch (error) {
    await release?.().catch((e) => console.error('[revise-section] release failed', e))
    await refund?.().catch((e) => console.error('[usage] refund failed', e))
    const requestId = crypto.randomUUID()
    console.error('[revise-section]', requestId, error)
    return NextResponse.json(
      { error: 'Failed to revise section', requestId },
      { status: 500 }
    )
  }
}
