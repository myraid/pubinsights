import { NextResponse } from "next/server"
import Stripe from "stripe"
import { adminAuth, adminDb } from "@/app/lib/firebase/admin"
import { FieldValue } from "firebase-admin/firestore"
import { requireUser } from "@/app/lib/auth/require-user"

if (!process.env.STRIPE_SECRET_KEY) {
  console.warn("STRIPE_SECRET_KEY is not set")
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const stripe = process.env.STRIPE_SECRET_KEY
  ? new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: '2024-06-20' })
  : null

async function getOrCreateStripeCustomer(userId: string, email: string): Promise<string> {
  const userDoc = await adminDb.collection('users').doc(userId).get()
  const data = userDoc.data() ?? {}

  if (data.stripeCustomerId) {
    return data.stripeCustomerId as string
  }

  const customer = await stripe!.customers.create({
    email,
    metadata: { userId },
  })

  await adminDb.collection('users').doc(userId).update({
    stripeCustomerId: customer.id,
    updatedAt: FieldValue.serverTimestamp(),
  })

  return customer.id
}

export async function POST(request: Request) {
  try {
    const uid = await requireUser(request)
    if (uid instanceof NextResponse) return uid

    const { planId } = await request.json()

    if (!planId) {
      return NextResponse.json({ error: "planId is required" }, { status: 400 })
    }

    if (planId === "free") {
      return NextResponse.json({ url: "/" })
    }

    if (planId !== "creator") {
      return NextResponse.json({ error: "Invalid planId" }, { status: 400 })
    }

    if (!stripe) {
      console.error('[checkout]', 'STRIPE_SECRET_KEY is not set')
      return NextResponse.json({ error: "Billing is not configured" }, { status: 500 })
    }

    const priceId = process.env.STRIPE_PRICE_CREATOR
    if (!priceId) {
      console.error('[checkout]', 'STRIPE_PRICE_CREATOR is not set')
      return NextResponse.json({ error: "Billing is not configured" }, { status: 500 })
    }

    const successUrl = process.env.STRIPE_SUCCESS_URL
    const cancelUrl = process.env.STRIPE_CANCEL_URL
    if (!successUrl || !cancelUrl) {
      console.error("STRIPE_SUCCESS_URL or STRIPE_CANCEL_URL is not set")
      return NextResponse.json({ error: "Billing is not configured" }, { status: 500 })
    }

    const userData = (await adminDb.collection('users').doc(uid).get()).data() ?? {}
    if (
      userData.stripeSubscriptionId &&
      !['canceled', 'incomplete_expired'].includes(userData.subscriptionStatus as string)
    ) {
      return NextResponse.json(
        { error: 'You already have a subscription. Use Manage plan to update it.' },
        { status: 409 }
      )
    }

    const { email } = await adminAuth.getUser(uid)
    if (!email) {
      return NextResponse.json({ error: "Account has no email" }, { status: 400 })
    }

    const stripeCustomerId = await getOrCreateStripeCustomer(uid, email)

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer: stripeCustomerId,
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: successUrl,
      cancel_url: cancelUrl,
      metadata: { userId: uid },
    })

    return NextResponse.json({ url: session.url })
  } catch (error) {
    const requestId = crypto.randomUUID()
    console.error("[checkout]", requestId, error)
    return NextResponse.json(
      { error: "Failed to create checkout session", requestId },
      { status: 500 }
    )
  }
}
