import { NextRequest, NextResponse } from 'next/server'
import { adminDb } from '@/app/lib/firebase/admin'
import { FieldValue } from 'firebase-admin/firestore'
import { requireUser } from '@/app/lib/auth/require-user'
import { TIER_LIMITS } from '@/app/lib/billing/tiers'
import type { SubscriptionTier } from '@/app/lib/billing/tiers'
import { DEFAULT_TARGET_WORDS_PER_CHAPTER } from '@/app/types/firebase'

interface OutlineChapter {
  Chapter: number
  Title: string
  Summary?: string
  KeyTopics?: string[]
}

export async function POST(request: NextRequest) {
  try {
    const uid = await requireUser(request)
    if (uid instanceof NextResponse) return uid

    const { projectId, title, outlineSnapshot, aiContext, targetWordsPerChapter } = await request.json()

    if (!projectId || !title || !Array.isArray(outlineSnapshot?.Chapters)) {
      return NextResponse.json(
        { error: 'Missing required fields: projectId, title, outlineSnapshot' },
        { status: 400 }
      )
    }

    const projectDoc = await adminDb.doc(`projects/${projectId}`).get()
    if (!projectDoc.exists || projectDoc.data()!.userId !== uid) {
      return NextResponse.json({ error: 'Project not found or access denied' }, { status: 403 })
    }

    const chapters = outlineSnapshot.Chapters as OutlineChapter[]
    if (chapters.length > 200) {
      return NextResponse.json({ error: 'Outline has too many chapters' }, { status: 400 })
    }
    const words =
      typeof targetWordsPerChapter === 'number' && targetWordsPerChapter > 0
        ? targetWordsPerChapter
        : DEFAULT_TARGET_WORDS_PER_CHAPTER

    const userRef = adminDb.doc(`users/${uid}`)
    const msRef = adminDb.collection(`projects/${projectId}/manuscripts`).doc()

    // Cap check and creation in one transaction; the write to the user doc makes
    // concurrent creations conflict so the retry sees the first book.
    const capped = await adminDb.runTransaction(async (tx) => {
      const userDoc = await tx.get(userRef)
      const tier = (userDoc.data()?.subscriptionTier ?? 'free') as SubscriptionTier
      if (!TIER_LIMITS[tier].unlimited) {
        const existing = await tx.get(
          adminDb.collectionGroup('manuscripts').where('userId', '==', uid).limit(1)
        )
        if (!existing.empty) return true
      }

      tx.set(userRef, { updatedAt: FieldValue.serverTimestamp() }, { merge: true })
      tx.set(msRef, {
        projectId,
        userId: uid,
        title,
        status: 'in_progress',
        totalChapters: chapters.length,
        completedChapters: 0,
        totalWordCount: 0,
        outlineSnapshot,
        targetWordsPerChapter: words,
        aiContext: typeof aiContext === 'string' ? aiContext.trim() : '',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      })
      for (const ch of chapters) {
        tx.set(msRef.collection('chapters').doc(), {
          chapterNumber: ch.Chapter,
          title: ch.Title,
          status: 'not_started',
          totalSections: 0,
          completedSections: 0,
          content: '',
          wordCount: 0,
          outlineContext: {
            summary: ch.Summary || '',
            keyTopics: ch.KeyTopics || [],
          },
          sectionPlan: [],
          aiGenerated: false,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        })
      }
      return false
    })

    if (capped) {
      return NextResponse.json(
        { error: 'Your plan includes one book. Upgrade to create more.' },
        { status: 403 }
      )
    }

    return NextResponse.json({ manuscriptId: msRef.id })
  } catch (error) {
    console.error('[create-manuscript] error:', error)
    return NextResponse.json({ error: 'Failed to create manuscript' }, { status: 500 })
  }
}
