import { describe, it, expect, vi } from 'vitest';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/app/lib/firebase/admin', () => ({
  adminDb: { collection: () => ({ doc: () => ({ get }) }) },
}));

import { checkChapterAccess } from './usage';

const asTier = (tier: string) =>
  get.mockResolvedValue({ exists: true, data: () => ({ subscriptionTier: tier }) });

describe('checkChapterAccess', () => {
  it('allows Creator chapter 1', async () => {
    asTier('creator');
    expect((await checkChapterAccess('u', 1)).allowed).toBe(true);
  });

  it('denies Creator chapter 2+', async () => {
    asTier('creator');
    expect((await checkChapterAccess('u', 2)).allowed).toBe(false);
  });

  it('denies Creator when the chapter number is missing or not a number', async () => {
    asTier('creator');
    for (const bad of [undefined, null, '1', NaN, 0, -1]) {
      const res = await checkChapterAccess('u', bad as unknown as number);
      expect(res.allowed).toBe(false);
      expect(res.reason).toMatch(/Chapter 1 preview complete/);
    }
  });
});
