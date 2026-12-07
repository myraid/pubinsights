import { NextResponse } from 'next/server';
import { searchAmazonBooks } from '@/app/lib/services/amazon-scraper';
import { requireUser } from '@/app/lib/auth/require-user';
import { checkAndIncrementUsage, refundUsage } from '@/app/lib/billing/usage';
import { getCached, setCached } from '@/app/lib/research-cache';

export async function GET(request: Request) {
  const uid = await requireUser(request);
  if (uid instanceof NextResponse) return uid;

  const { searchParams } = new URL(request.url);
  const keywords = searchParams.get('keywords');

  if (!keywords) {
    return NextResponse.json({ error: 'Keywords are required' }, { status: 400 });
  }

  const page = Number(searchParams.get('page')) || 1;
  const kind = `amazon-p${page}`;

  const cached = await getCached(kind, keywords);
  if (cached) return NextResponse.json(cached);

  const usageCheck = await checkAndIncrementUsage(uid, 'searches');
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
  const refund = () => refundUsage(uid, 'searches', usageCheck.monthKey);

  try {
    const books = await searchAmazonBooks(keywords);
    // Empty results are often transient; do not cache them for 24h.
    if (books.length > 0) await setCached(kind, keywords, books);
    return NextResponse.json(books);
  } catch (error) {
    await refund().catch((e) => console.error('Usage refund failed:', e));
    const requestId = crypto.randomUUID();
    console.error('[amazon-books/search]', requestId, error);
    return NextResponse.json(
      { error: 'Failed to fetch books from Amazon', requestId },
      { status: 500 }
    );
  }
}
