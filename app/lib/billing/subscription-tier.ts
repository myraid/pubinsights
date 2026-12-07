import type Stripe from 'stripe'

export const PAST_DUE_GRACE_MS = 7 * 24 * 60 * 60 * 1000

export function tierForSubscription(
  status: Stripe.Subscription.Status,
  pastDueSince: number | null,
  now: number
): { tier: 'creator' | 'free'; pastDueSince: number | null } {
  switch (status) {
    case 'active':
    case 'trialing':
      return { tier: 'creator', pastDueSince: null }
    case 'past_due': {
      const since = pastDueSince ?? now
      return { tier: now - since < PAST_DUE_GRACE_MS ? 'creator' : 'free', pastDueSince: since }
    }
    default:
      // unpaid, canceled, incomplete, incomplete_expired, paused
      return { tier: 'free', pastDueSince: null }
  }
}
