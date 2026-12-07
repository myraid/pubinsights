import { adminDb } from '@/app/lib/firebase/admin'
import { FieldValue } from 'firebase-admin/firestore'

type SectionData = FirebaseFirestore.DocumentData

/**
 * Writes to a section only while the caller still holds its claim (status
 * `generating` and the same `generationStartedAt` token). Returns false, writing
 * nothing, if the claim was lost to an expired lease and a newer claimant.
 */
export async function fencedUpdate(
  sectionPath: string,
  token: number,
  build: (cur: SectionData) => Record<string, unknown>
): Promise<boolean> {
  const ref = adminDb.doc(sectionPath)
  return adminDb.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data()
    if (!cur || cur.status !== 'generating' || cur.generationStartedAt !== token) return false
    tx.update(ref, {
      generationStartedAt: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
      ...build(cur),
    })
    return true
  })
}

/** Gives a claimed section back as `status`, only if the claim is still ours. */
export function fencedRelease(
  sectionPath: string,
  token: number,
  status: (cur: SectionData) => string
): Promise<boolean> {
  return fencedUpdate(sectionPath, token, (cur) => ({ status: status(cur) }))
}
