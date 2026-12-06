import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextResponse } from 'next/server';

const { verifyIdToken } = vi.hoisted(() => ({ verifyIdToken: vi.fn() }));
vi.mock('@/app/lib/firebase/admin', () => ({ adminAuth: { verifyIdToken } }));

import { requireUser } from './require-user';

const req = (auth?: string) =>
  new Request('http://x/api', { headers: auth ? { authorization: auth } : {} });

describe('requireUser', () => {
  beforeEach(() => verifyIdToken.mockReset());

  it('returns 401 with no Authorization header', async () => {
    const res = await requireUser(req());
    expect(res).toBeInstanceOf(NextResponse);
    expect((res as NextResponse).status).toBe(401);
    expect(await (res as NextResponse).json()).toEqual({ error: 'Unauthorized' });
  });

  it('returns 401 when the token is rejected', async () => {
    verifyIdToken.mockRejectedValueOnce(new Error('bad'));
    const res = await requireUser(req('Bearer bad'));
    expect((res as NextResponse).status).toBe(401);
  });

  it('returns the uid for a valid token', async () => {
    verifyIdToken.mockResolvedValue({ uid: 'u1' });
    expect(await requireUser(req('Bearer good'))).toBe('u1');
    expect(verifyIdToken).toHaveBeenCalledWith('good');
  });
});
