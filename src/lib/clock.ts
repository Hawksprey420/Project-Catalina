export const MANILA_CUTOFF_UTC = new Date('2027-06-30T16:00:00.000Z')
export const TERM_2026_2027_START = new Date('2026-06-30T16:00:00.000Z')
export const TERM_2026_2027_END = MANILA_CUTOFF_UTC
export const TERM_2027_2028_START = MANILA_CUTOFF_UTC
export const TERM_2027_2028_END = new Date('2028-06-30T16:00:00.000Z')
export const TERM_EXPIRED_START = new Date('2025-06-30T16:00:00.000Z')
export const TERM_EXPIRED_END = new Date('2026-06-30T16:00:00.000Z')

let testClockOverride: Date | null = null

export function setTestClock(value: Date | null): void {
  testClockOverride = value ? new Date(value.getTime()) : null
}

export function getNow(): Date {
  return testClockOverride ? new Date(testClockOverride.getTime()) : new Date()
}

// Start is inclusive and end is exclusive so expired access ends at exact cutoff.
export function isTermActive(startsAt: Date | string, endsAt: Date | string, now: Date): boolean {
  const startMs = startsAt instanceof Date ? startsAt.getTime() : Date.parse(startsAt)
  const endMs = endsAt instanceof Date ? endsAt.getTime() : Date.parse(endsAt)
  const nowMs = now.getTime()
  return startMs <= nowMs && nowMs < endMs
}

export function resolveRequestNow(req: Request): Date {
  if (process.env.NODE_ENV !== 'production' && process.env.CATALINA_ALLOW_TEST_CLOCK === '1') {
    const header = req.headers.get('x-catalina-test-now')
    if (header) {
      const parsed = new Date(header)
      if (!Number.isNaN(parsed.getTime())) {
        return parsed
      }
    }
  }
  return getNow()
}
