import { NextResponse } from "next/server"
import Stripe from "stripe"
import { adminDb } from "@/app/lib/firebase/admin"
import { requireUser } from "@/app/lib/auth/require-user"

if (!process.env.STRIPE_SECRET_KEY) {
  console.warn("STRIPE_SECRET_KEY is not set")
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const stripe = process.env.STRIPE_SECRET_KEY
  ? new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: '2024-06-20' })
  : null

export async function POST(request: Request) {
  const uid = await requireUser(request)
  if (uid instanceof NextResponse) return uid

  const returnUrl = process.env.STRIPE_PORTAL_RETURN_URL
  if (!stripe || !returnUrl) {
    return NextResponse.json({ error: 'Billing is not configured' }, { status: 500 })
  }

  try {
    const userDoc = await adminDb.collection('users').doc(uid).get()
    const stripeCustomerId = userDoc.data()?.stripeCustomerId as string | undefined
    if (!stripeCustomerId) {
      return NextResponse.json({ error: 'No subscription to manage' }, { status: 400 })
    }

    const session = await stripe.billingPortal.sessions.create({
      customer: stripeCustomerId,
      return_url: returnUrl,
    })
    return NextResponse.json({ url: session.url })
  } catch (error) {
    const requestId = crypto.randomUUID()
    console.error('[billing-portal]', requestId, error)
    return NextResponse.json({ error: 'Could not open billing portal', requestId }, { status: 500 })
  }
}
