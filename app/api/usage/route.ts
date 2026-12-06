import { NextResponse } from 'next/server'
import { getUserUsage } from '@/app/lib/billing/usage'
import { requireUser } from '@/app/lib/auth/require-user'

export async function GET(request: Request) {
  const uid = await requireUser(request)
  if (uid instanceof NextResponse) return uid

  try {
    const usage = await getUserUsage(uid)
    if (!usage) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }
    return NextResponse.json(usage)
  } catch (error) {
    const requestId = crypto.randomUUID()
    console.error('[usage]', requestId, error)
    return NextResponse.json({ error: 'Failed to fetch usage', requestId }, { status: 500 })
  }
}
