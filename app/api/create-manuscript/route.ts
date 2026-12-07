import { NextRequest, NextResponse } from 'next/server'
import { adminDb } from '@/app/lib/firebase/admin'
import { FieldValue } from 'firebase-admin/firestore'
import { requireUser } from '@/app/lib/auth/require-user'
import { TIER_LIMITS } from '@/app/lib/billing/tiers'
import type { SubscriptionTier } from '@/app/lib/billing/tiers'
import { DEFAULT_TARGET_WORDS_PER_CHAPTER } from '@/app/types/firebase'
import { normalizeBookWords } from '@/app/lib/manuscript/length'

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
    const bookWords = normalizeBookWords(targetBookWords)

    const userRef = adminDb.doc(`users/${uid}`)
    const msRef = adminDb.collection(`projects/${projectId}/manuscripts`).doc()

    // Cap checks and creation in one transaction; the write to the user doc makes
    // concurrent creations conflict so the retry sees the first book.
    const refused = await adminDb.runTransaction(async (tx): Promise<'project' | 'plan' | null> => {
      // One manuscript per project, for every user.
      const inProject = await tx.get(adminDb.collection(`projects/${projectId}/manuscripts`).limit(1))
      if (!inProject.empty) return 'project'

      const userDoc = await tx.get(userRef)
      const tier = (userDoc.data()?.subscriptionTier ?? 'free') as SubscriptionTier
      if (!TIER_LIMITS[tier].unlimited) {
        const existing = await tx.get(
          adminDb.collectionGroup('manuscripts').where('userId', '==', uid).limit(1)
        )
        if (!existing.empty) return 'plan'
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
      return null
    })

    if (refused === 'project') {
      return NextResponse.json(
        { error: 'This project already has a manuscript.' },
        { status: 409 }
      )
    }
    if (refused === 'plan') {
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
