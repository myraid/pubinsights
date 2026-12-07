// Runs against the Firestore emulator: `npm run test:emulator` (sets FIRESTORE_EMULATOR_HOST).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'

// The real admin module builds credentials from service-account env vars. Here we
// swap in an Admin app with just a demo project id. It is deliberately not
// 'demo-pubinsights': the rules test clears that project's database in beforeEach,
// and test files run in parallel; the Admin SDK talks to the
// emulator automatically when FIRESTORE_EMULATOR_HOST is set.
vi.mock('@/app/lib/firebase/admin', () => ({
  adminDb: getFirestore(initializeApp({ projectId: 'demo-pubinsights-usage' })),
}))

import { adminDb } from '@/app/lib/firebase/admin'
import { checkAndIncrementUsage, refundUsage } from './usage'
import { TIER_LIMITS, getMonthKey } from './tiers'

const monthKey = getMonthKey()
const limit = TIER_LIMITS.creator.sections
let uid: string

async function seed(count: number, tier = 'creator') {
  await adminDb.collection('users').doc(uid).set({
    subscriptionTier: tier,
    usage: { [monthKey]: { sections: count } },
  })
}

async function stored(): Promise<number> {
  const snap = await adminDb.collection('users').doc(uid).get()
  return snap.data()?.usage?.[monthKey]?.sections ?? 0
}

describe('usage quota (emulator)', () => {
  beforeEach(() => {
    uid = `u-${Date.now()}-${Math.random().toString(36).slice(2)}`
  })

  it('allows exactly one of 10 parallel calls when at limit-1', async () => {
    await seed(limit - 1)
    const settled = await Promise.allSettled(
      Array.from({ length: 10 }, () => checkAndIncrementUsage(uid, 'sections'))
    )
    const rejected = settled.filter((r) => r.status === 'rejected')
    expect(rejected, `calls rejected (transaction contention?): ${rejected.map((r) => String((r as PromiseRejectedResult).reason))}`).toHaveLength(0)
    const results = settled.map((r) => (r as PromiseFulfilledResult<Awaited<ReturnType<typeof checkAndIncrementUsage>>>).value)
    expect(results.filter((r) => r.allowed)).toHaveLength(1)
    expect(results.every((r) => r.monthKey === monthKey)).toBe(true)
    expect(await stored()).toBe(limit)
  })

  it('auto-creates a free-tier user doc and charges it', async () => {
    const r = await checkAndIncrementUsage(uid, 'sections')
    expect(r).toMatchObject({ allowed: true, tier: 'free', current: 1 })
    expect(await stored()).toBe(1)
  })

  it('refund restores the count after a charge', async () => {
    await seed(3)
    const r = await checkAndIncrementUsage(uid, 'sections')
    expect(await stored()).toBe(4)
    await refundUsage(uid, 'sections', r.monthKey)
    expect(await stored()).toBe(3)
  })

  it('refund never goes below 0', async () => {
    await seed(0)
    await refundUsage(uid, 'sections', monthKey)
    await refundUsage(uid, 'sections', monthKey)
    expect(await stored()).toBe(0)
  })

  it('unlimited tier is allowed without writing usage, and refund is a no-op', async () => {
    await adminDb.collection('users').doc(uid).set({ subscriptionTier: 'beta' })
    const r = await checkAndIncrementUsage(uid, 'sections')
    expect(r.allowed).toBe(true)
    await refundUsage(uid, 'sections', r.monthKey)
    expect(await stored()).toBe(0)
  })
})
