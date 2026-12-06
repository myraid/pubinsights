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
    await setCached(kind, keywords, books);
    return NextResponse.json(books);
  } catch (error) {
    await refund().catch((e) => console.error('Usage refund failed:', e));
    console.error('Error fetching Amazon books:', error);
    return NextResponse.json(
      { error: 'Failed to fetch books from Amazon', details: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
