import { NextRequest, NextResponse } from 'next/server'
import { adminDb } from '@/app/lib/firebase/admin'
import { FieldValue } from 'firebase-admin/firestore'
import { requireUser } from '@/app/lib/auth/require-user'
import { TIER_LIMITS } from '@/app/lib/billing/tiers'
import type { SubscriptionTier } from '@/app/lib/billing/tiers'
import { DEFAULT_TARGET_WORDS_PER_CHAPTER } from '@/app/types/firebase'

/** 400 printed pages; well past any book the planner is tuned for. */
const MAX_BOOK_WORDS = 120000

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

    const { projectId, title, outlineSnapshot, aiContext, targetWordsPerChapter, targetBookWords } = await request.json()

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
    if (chapters.some((ch) => typeof ch?.Title !== 'string' || !ch.Title.trim())) {
      return NextResponse.json({ error: 'Each chapter needs a title' }, { status: 400 })
    }
    const words =
      typeof targetWordsPerChapter === 'number' && targetWordsPerChapter > 0
        ? targetWordsPerChapter
        : DEFAULT_TARGET_WORDS_PER_CHAPTER
    const bookWords =
      typeof targetBookWords === 'number' && Number.isFinite(targetBookWords) && targetBookWords > 0
        ? Math.min(Math.round(targetBookWords), MAX_BOOK_WORDS)
        : null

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
        // With a book target, the even split is the per-chapter default; the planner
        // rebalances it chapter by chapter (see chapterBaseline).
        targetWordsPerChapter: bookWords ? Math.round(bookWords / chapters.length) : words,
        targetBookWords: bookWords,
        aiContext: typeof aiContext === 'string' ? aiContext.trim() : '',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      })
      for (const [i, ch] of chapters.entries()) {
        tx.set(msRef.collection('chapters').doc(), {
          chapterNumber: i + 1,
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
        { error: 'Your plan includes one book.' },
        { status: 403 }
      )
    }

    return NextResponse.json({ manuscriptId: msRef.id })
  } catch (error) {
    const requestId = crypto.randomUUID()
    console.error('[create-manuscript]', requestId, error)
    return NextResponse.json({ error: 'Failed to create manuscript', requestId }, { status: 500 })
  }
}
