import { describe, expect, it } from 'vitest'
import type Stripe from 'stripe'
import { PAST_DUE_GRACE_MS, tierForSubscription } from './subscription-tier'

const NOW = 1_800_000_000_000

describe('tierForSubscription', () => {
  it.each(['active', 'trialing'] as const)('%s -> creator and clears pastDueSince', (status) => {
    expect(tierForSubscription(status, NOW - 1000, NOW)).toEqual({ tier: 'creator', pastDueSince: null })
  })

  it.each(['unpaid', 'canceled', 'incomplete_expired', 'paused', 'incomplete'] as const)(
    '%s -> free and clears pastDueSince',
    (status: Stripe.Subscription.Status) => {
      expect(tierForSubscription(status, NOW - 1000, NOW)).toEqual({ tier: 'free', pastDueSince: null })
    }
  )

  it('past_due with no start begins the grace period at now', () => {
    expect(tierForSubscription('past_due', null, NOW)).toEqual({ tier: 'creator', pastDueSince: NOW })
  })

  it('past_due just inside 7 days stays creator and keeps pastDueSince', () => {
    const since = NOW - PAST_DUE_GRACE_MS + 1
    expect(tierForSubscription('past_due', since, NOW)).toEqual({ tier: 'creator', pastDueSince: since })
  })

  it('past_due at exactly 7 days is free and keeps pastDueSince', () => {
    const since = NOW - PAST_DUE_GRACE_MS
    expect(tierForSubscription('past_due', since, NOW)).toEqual({ tier: 'free', pastDueSince: since })
  })
})
