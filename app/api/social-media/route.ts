import { NextResponse } from 'next/server'
import { generateAdCopy, generateSocialPost } from '@/app/lib/agents/social-agent'
import { logGeneration } from '@/app/lib/agents/generation-logger'
import { ROUTES } from '@/app/lib/ai/routes'

const MODEL = ROUTES['social.generate'].model
import { checkAndIncrementUsage, refundUsage } from '@/app/lib/billing/usage'
import { requireUser } from '@/app/lib/auth/require-user'

export async function POST(request: Request) {
  let refund: (() => Promise<void>) | undefined
  try {
    const uid = await requireUser(request)
    if (uid instanceof NextResponse) return uid

    const contentType = request.headers.get('content-type')

    if (contentType && contentType.includes('application/json')) {
      const { title, price, author, description, salePrice } = await request.json()

      if (!title) {
        return NextResponse.json(
          { error: 'Title is required' },
          { status: 400 }
        )
      }

      // Check usage limits
      const usageCheck = await checkAndIncrementUsage(uid, 'social')
      if (!usageCheck.allowed) {
        return NextResponse.json(
          { error: 'usage_limit_exceeded', tier: usageCheck.tier, current: usageCheck.current, limit: usageCheck.limit },
          { status: 429 }
        )
      }
      refund = () => refundUsage(uid, 'social', usageCheck.monthKey)

      const generatedContent = await generateAdCopy(
        { title, price, author, description },
        salePrice || price || '0'
      )

      logGeneration(uid, 'social_ad', { title, salePrice }, { generatedContent } as Record<string, unknown>, MODEL);

      return NextResponse.json({
        success: true,
        generatedContent,
      })
    } else {
      const formData = await request.formData()

      const title = formData.get('title') as string
      const bookDescription = formData.get('bookDescription') as string
      const contentTypeField = formData.get('contentType') as string
      const salePrice = formData.get('salePrice') as string | null
      const postInfo = formData.get('postInfo') as string | null

      if (!title || !bookDescription) {
        return NextResponse.json(
          { error: 'Title and book description are required' },
          { status: 400 }
        )
      }

      // Check usage limits
      const usageCheck2 = await checkAndIncrementUsage(uid, 'social')
      if (!usageCheck2.allowed) {
        return NextResponse.json(
          { error: 'usage_limit_exceeded', tier: usageCheck2.tier, current: usageCheck2.current, limit: usageCheck2.limit },
          { status: 429 }
        )
      }
      refund = () => refundUsage(uid, 'social', usageCheck2.monthKey)

      let generatedContent;
      let logType: 'social_ad' | 'social_post';

      if (contentTypeField === 'ad') {
        generatedContent = await generateAdCopy(
          { title, description: bookDescription },
          salePrice || '0'
        )
        logType = 'social_ad';
      } else {
        generatedContent = await generateSocialPost(
          title,
          bookDescription,
          postInfo || ''
        )
        logType = 'social_post';
      }

      logGeneration(uid, logType, { title, bookDescription, contentType: contentTypeField }, { generatedContent } as Record<string, unknown>, MODEL);

      return NextResponse.json({
        success: true,
        generatedContent,
      })
    }
  } catch (error) {
    await refund?.().catch((e) => console.error('[usage] refund failed', e))
    const requestId = crypto.randomUUID()
    console.error('[social-media]', requestId, error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to process request',
        requestId
      },
      { status: 500 }
    )
  }
}
