import { adminDb } from '@/app/lib/firebase/admin'

export const CACHE_TTL_MS = 24 * 60 * 60 * 1000

export function normalizeKeyword(keyword: string): string {
  return keyword.trim().toLowerCase().replace(/\s+/g, ' ')
}

export function cacheDocId(kind: string, keyword: string): string {
  return `${kind}:${encodeURIComponent(normalizeKeyword(keyword))}`
}

export function isFresh(createdAt: number, now: number = Date.now()): boolean {
  return now - createdAt < CACHE_TTL_MS
}

/** Returns cached data if fresh, else null. Read failures count as a miss. */
export async function getCached<T>(kind: string, keyword: string): Promise<T | null> {
  try {
    const snap = await adminDb.collection('researchCache').doc(cacheDocId(kind, keyword)).get()
    if (!snap.exists) return null
    const doc = snap.data() as { data: T; createdAt: number }
    return isFresh(doc.createdAt) ? doc.data : null
  } catch (error) {
    console.error('researchCache read failed:', error)
    return null
  }
}

/** Stores a successful result. Write failures are logged and ignored. */
export async function setCached(kind: string, keyword: string, data: unknown): Promise<void> {
  try {
    await adminDb
      .collection('researchCache')
      .doc(cacheDocId(kind, keyword))
      .set({ keyword: normalizeKeyword(keyword), data, createdAt: Date.now() })
  } catch (error) {
    console.error('researchCache write failed:', error)
  }
}
