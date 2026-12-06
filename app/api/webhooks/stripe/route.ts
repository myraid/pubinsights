import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { adminDb } from '@/app/lib/firebase/admin'
import { FieldValue } from 'firebase-admin/firestore'
import { tierForSubscription } from '@/app/lib/billing/subscription-tier'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, { apiVersion: '2024-06-20' })

async function getUserIdByStripeCustomer(customerId: string): Promise<string | null> {
  const snap = await adminDb
    .collection('users')
    .where('stripeCustomerId', '==', customerId)
    .limit(1)
    .get()
  return snap.empty ? null : snap.docs[0].id
}

type UserData = FirebaseFirestore.DocumentData | undefined

/**
 * Atomically: skip if event already processed, else compute + write the user update and
 * create the marker. A failure rolls back both, so Stripe's retry reprocesses the event.
 * `build` returns the fields to merge; tier fields are dropped for manually granted beta users.
 */
async function applyOnce(
  event: Stripe.Event,
  userId: string,
  build: (user: UserData) => Record<string, unknown>
): Promise<void> {
  const markerRef = adminDb.collection('processedStripeEvents').doc(event.id)
  const userRef = adminDb.collection('users').doc(userId)

  await adminDb.runTransaction(async (tx) => {
    const [marker, userSnap] = await Promise.all([tx.get(markerRef), tx.get(userRef)])
    if (marker.exists) return

    const user = userSnap.data()
    const markerFields = { type: event.type, createdAt: FieldValue.serverTimestamp() }
    // Out-of-order delivery: a stale event must not overwrite newer state.
    const lastAt = user?.lastStripeEventAt
    if (typeof lastAt === 'number' && lastAt > event.created) {
      tx.create(markerRef, markerFields)
      return
    }
    const fields = build(user)
    if (user?.subscriptionTier === 'beta') delete fields.subscriptionTier

    tx.set(
      userRef,
      { ...fields, lastStripeEventAt: event.created, updatedAt: FieldValue.serverTimestamp() },
      { merge: true }
    )
    tx.create(markerRef, markerFields)
  })
}

export async function POST(request: Request) {
  const body = await request.text()
  const sig = request.headers.get('stripe-signature')

  if (!sig) {
    return NextResponse.json({ error: 'Missing stripe-signature header' }, { status: 400 })
  }

  let event: Stripe.Event
  try {
    event = stripe.webhooks.constructEvent(body, sig, process.env.STRIPE_WEBHOOK_SECRET!)
  } catch (err) {
    console.error('Stripe webhook signature verification failed:', err)
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session
        if (session.mode !== 'subscription') break

        const userId = session.metadata?.userId
        if (!userId) {
          console.error('checkout.session.completed: missing userId in metadata')
          break
        }

        await applyOnce(event, userId, () => ({
          subscriptionTier: 'creator',
          subscriptionStatus: 'active',
          stripeCustomerId: session.customer as string,
          stripeSubscriptionId: session.subscription as string,
          pastDueSince: null,
        }))
        break
      }

      case 'customer.subscription.updated': {
        const sub = event.data.object as Stripe.Subscription
        const userId = await getUserIdByStripeCustomer(sub.customer as string)
        if (!userId) break

        await applyOnce(event, userId, (user) => {
          const { tier, pastDueSince } = tierForSubscription(
            sub.status,
            typeof user?.pastDueSince === 'number' ? user.pastDueSince : null,
            Date.now()
          )
          return { subscriptionTier: tier, subscriptionStatus: sub.status, pastDueSince }
        })
        break
      }

      case 'customer.subscription.deleted': {
        const sub = event.data.object as Stripe.Subscription
        const userId = await getUserIdByStripeCustomer(sub.customer as string)
        if (!userId) break

        await applyOnce(event, userId, () => ({
          subscriptionTier: 'free',
          subscriptionStatus: 'canceled',
          stripeSubscriptionId: FieldValue.delete(),
          pastDueSince: null,
        }))
        break
      }

      default:
        // Ignore unhandled event types
        break
    }

    return NextResponse.json({ received: true })
  } catch (error) {
    console.error('Webhook handler error:', error)
    return NextResponse.json({ error: 'Webhook handler failed' }, { status: 500 })
  }
}
