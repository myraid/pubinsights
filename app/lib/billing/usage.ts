import { adminDb } from '@/app/lib/firebase/admin'
import { FieldValue } from 'firebase-admin/firestore'
import { getMonthKey, TIER_LIMITS } from './tiers'
import type { SubscriptionTier } from './tiers'

export type UsageType = 'insights' | 'outlines' | 'sections' | 'social' | 'searches'

export interface UsageCheckResult {
  allowed: boolean
  tier: SubscriptionTier
  current: number
  limit: number
  monthKey: string
}

/**
 * Checks if the user is within their monthly limit for the given operation type.
 * If allowed, increments the counter in the same transaction, so concurrent
 * requests cannot exceed the limit. Call this before the expensive AI operation
 * and call refundUsage(uid, type, result.monthKey) if the work then fails.
 */
export async function checkAndIncrementUsage(
  userId: string,
  type: UsageType
): Promise<UsageCheckResult> {
  const monthKey = getMonthKey()
  const userRef = adminDb.collection('users').doc(userId)

  return adminDb.runTransaction(async (tx) => {
    const userDoc = await tx.get(userRef)

    if (!userDoc.exists) {
      // Auto-create user doc with free tier defaults
      tx.set(userRef, {
        subscriptionTier: 'free',
        subscriptionStatus: null,
        usage: {},
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      })
    }

    const data = (userDoc.exists ? userDoc.data() : {}) as Record<string, unknown>
    const tier = (data.subscriptionTier ?? 'free') as SubscriptionTier
    const tierConfig = TIER_LIMITS[tier]

    // Beta users have unlimited access — skip limit check
    if (tierConfig.unlimited) {
      return { allowed: true, tier, current: 0, limit: 9999, monthKey }
    }

    const monthUsage = ((data.usage ?? {}) as Record<string, Record<string, number>>)[monthKey] ?? {}
    const current = monthUsage[type] ?? 0
    const limit = tierConfig[type]

    if (current >= limit) {
      return { allowed: false, tier, current, limit, monthKey }
    }

    // set+merge (not update) so it also works when the doc was just created above
    tx.set(
      userRef,
      { usage: { [monthKey]: { [type]: current + 1 } }, updatedAt: FieldValue.serverTimestamp() },
      { merge: true }
    )

    return { allowed: true, tier, current: current + 1, limit, monthKey }
  })
}

/**
 * Gives back one unit charged by checkAndIncrementUsage (e.g. when the work failed).
 * Never goes below 0; no-op for unlimited tiers.
 */
export async function refundUsage(userId: string, type: UsageType, monthKey: string): Promise<void> {
  const userRef = adminDb.collection('users').doc(userId)

  await adminDb.runTransaction(async (tx) => {
    const userDoc = await tx.get(userRef)
    if (!userDoc.exists) return
    const data = userDoc.data() as Record<string, unknown>
    const tier = (data.subscriptionTier ?? 'free') as SubscriptionTier
    if (TIER_LIMITS[tier].unlimited) return

    const monthUsage = ((data.usage ?? {}) as Record<string, Record<string, number>>)[monthKey] ?? {}
    const current = monthUsage[type] ?? 0
    if (current <= 0) return

    tx.set(userRef, { usage: { [monthKey]: { [type]: current - 1 } } }, { merge: true })
  })
}

/**
 * Checks whether a user can access a given chapter.
 * Free: no chapter writing. Creator: Chapter 1 only. Beta: all chapters.
 * Future: $99 per-book purchase unlocks Chapter 2+.
 */
export async function checkChapterAccess(
  userId: string,
  chapterNumber: number
): Promise<{ allowed: boolean; tier: SubscriptionTier; reason?: string }> {
  const userDoc = await adminDb.collection('users').doc(userId).get()
  const data = (userDoc.exists ? userDoc.data() : {}) as Record<string, unknown>
  const tier = (data.subscriptionTier ?? 'free') as SubscriptionTier

  if (TIER_LIMITS[tier].unlimited) {
    return { allowed: true, tier }
  }

  if (tier === 'free') {
    return { allowed: false, tier, reason: 'Upgrade to Creator to start writing your book.' }
  }

  // Creator: Chapter 1 only. A missing or non-numeric chapter number is denied.
  if (chapterNumber !== 1) {
    return { allowed: false, tier, reason: 'Chapter 1 preview complete. Full book writing coming soon.' }
  }

  return { allowed: true, tier }
}

/**
 * Returns the current month's usage and limits for a user.
 * Used by the /api/usage endpoint and the Pricing component.
 */
export async function getUserUsage(userId: string) {
  const monthKey = getMonthKey()
  const userRef = adminDb.collection('users').doc(userId)
  const userDoc = await userRef.get()

  if (!userDoc.exists) {
    // Auto-create with free tier defaults so usage tracking works immediately
    await userRef.set({
      subscriptionTier: 'free',
      subscriptionStatus: null,
      usage: {},
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    })
    return {
      tier: 'free' as SubscriptionTier,
      subscriptionStatus: null,
      insights: { current: 0, limit: TIER_LIMITS.free.insights },
      outlines: { current: 0, limit: TIER_LIMITS.free.outlines },
      sections: { current: 0, limit: TIER_LIMITS.free.sections },
      social: { current: 0, limit: TIER_LIMITS.free.social },
      searches: { current: 0, limit: TIER_LIMITS.free.searches },
    }
  }

  const data = userDoc.data()!
  const tier = (data.subscriptionTier ?? 'free') as SubscriptionTier
  const monthUsage = (data.usage ?? {})[monthKey] ?? {}

  return {
    tier,
    subscriptionStatus: (data.subscriptionStatus as string) ?? null,
    insights: {
      current: (monthUsage.insights as number) ?? 0,
      limit: TIER_LIMITS[tier].insights,
    },
    outlines: {
      current: (monthUsage.outlines as number) ?? 0,
      limit: TIER_LIMITS[tier].outlines,
    },
    sections: {
      current: (monthUsage.sections as number) ?? 0,
      limit: TIER_LIMITS[tier].sections,
    },
    social: {
      current: (monthUsage.social as number) ?? 0,
      limit: TIER_LIMITS[tier].social,
    },
    searches: {
      current: (monthUsage.searches as number) ?? 0,
      limit: TIER_LIMITS[tier].searches,
    },
  }
}
