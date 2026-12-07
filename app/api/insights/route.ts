import { ROUTES } from '@/app/lib/ai/routes';
import { NextResponse } from 'next/server';
import { generateInsights } from '@/app/lib/agents/insights-agent';
import { logGeneration } from '@/app/lib/agents/generation-logger';
import { isIndieBook } from '@/app/lib/indie';
import { checkAndIncrementUsage, refundUsage } from '@/app/lib/billing/usage';
import { requireUser } from '@/app/lib/auth/require-user';

export async function POST(request: Request) {
  let refund: (() => Promise<void>) | undefined
  try {
    const uid = await requireUser(request);
    if (uid instanceof NextResponse) return uid;

    const data = await request.json();
    const { keyword, books, trendData } = data;

    console.log('Received insights request:', { keyword, booksCount: books?.length });

    if (!keyword) {
      console.error('Missing required fields:', { keyword });
      return NextResponse.json(
        { error: 'Missing required fields: keyword is required' },
        { status: 400 }
      );
    }

    const usageCheck = await checkAndIncrementUsage(uid, 'insights');
    if (!usageCheck.allowed) {
      return NextResponse.json(
        {
          error: 'usage_limit_exceeded',
          tier: usageCheck.tier,
          current: usageCheck.current,
          limit: usageCheck.limit,
        },
        { status: 429 }
      );
    }
    refund = () => refundUsage(uid, 'insights', usageCheck.monthKey);

    const enrichedBooks = books?.length
      ? (books as Array<Record<string, unknown>>).map((book) => {
          const desc = typeof book.description === 'string' ? book.description.slice(0, 500) : null;
          const reviews = Array.isArray(book.reviews)
            ? book.reviews.slice(0, 5).map((r: Record<string, unknown>) => ({
                title: r.title,
                rating: r.rating,
                content: typeof r.content === 'string' ? r.content.slice(0, 300) : '',
                is_verified: r.is_verified,
              }))
            : [];
          return {
            title: book.title,
            price: book.price,
            rating: book.rating,
            reviews_count: book.reviews_count,
            bsr: book.bsr,
            publisher: book.publisher,
            manufacturer: book.manufacturer,
            is_indie: isIndieBook(book.publisher, book.manufacturer),
            publication_date: book.publication_date,
            categories: book.categories,
            description: desc,
            review_ai_summary: book.review_ai_summary || null,
            rating_stars_distribution: book.rating_stars_distribution || [],
            top_reviews: reviews,
            image_url: book.image_url || null,
          };
        })
      : [];

    const result = await generateInsights(keyword, enrichedBooks, trendData);

    logGeneration(uid, 'insights', { keyword, booksCount: enrichedBooks.length }, result as unknown as Record<string, unknown>, ROUTES['market.analyze'].model);

    return NextResponse.json(result);
  } catch (error) {
    await refund?.().catch((e) => console.error('[usage] refund failed', e))
    const requestId = crypto.randomUUID();
    console.error('[insights]', requestId, error);
    return NextResponse.json(
      { error: 'Failed to process insights', requestId },
      { status: 500 }
    );
  }
}
