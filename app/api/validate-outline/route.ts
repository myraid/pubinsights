import { NextResponse } from 'next/server'
import { validateOutline } from '@/app/lib/agents/outline-agent'
import { checkAndIncrementUsage, refundUsage } from '@/app/lib/billing/usage'
import { requireUser } from '@/app/lib/auth/require-user'

export async function POST(request: Request) {
  let refund: (() => Promise<void>) | undefined
  try {
    const uid = await requireUser(request)
    if (uid instanceof NextResponse) return uid

    const { outline } = await request.json()

    if (!outline || !outline.Title || !Array.isArray(outline.Chapters)) {
      return NextResponse.json({ error: 'Valid outline with Title and Chapters is required' }, { status: 400 })
    }

    // Check usage limits (counts as an outline generation)
    const usageCheck = await checkAndIncrementUsage(uid, 'outlines')
    if (!usageCheck.allowed) {
      return NextResponse.json(
        {
          error: 'usage_limit_exceeded',
          tier: usageCheck.tier,
          current: usageCheck.current,
          limit: usageCheck.limit,
        },
        { status: 429 }
      )
    }
    refund = () => refundUsage(uid, 'outlines', usageCheck.monthKey)

    const content = await validateOutline(outline)
    const result = JSON.parse(content)

    return NextResponse.json(result)
  } catch (error) {
    await refund?.().catch((e) => console.error('[usage] refund failed', e))
    console.error('Error validating outline:', error)
    const errorMessage = error instanceof Error ? error.message : 'Failed to validate outline'
    return NextResponse.json({ error: errorMessage }, { status: 500 })
  }
}
