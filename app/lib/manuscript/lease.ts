export const GENERATION_LEASE_MS = 3 * 60 * 1000

/** A section is held only while it is `generating` and its claim is younger than the lease. */
export function isLeaseActive(
  status: string | undefined,
  generationStartedAt: number | undefined,
  now: number
): boolean {
  return (
    status === 'generating' &&
    typeof generationStartedAt === 'number' &&
    now - generationStartedAt < GENERATION_LEASE_MS
  )
}
