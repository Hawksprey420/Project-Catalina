import { NextResponse } from 'next/server'
import { assertPreflightSafe, getRuntimePool, runPreflight } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const report = await runPreflight(getRuntimePool())
    assertPreflightSafe(report)
    return NextResponse.json({
      ok: true,
      database: report.current_database,
      role: report.current_user,
      nonOwnerVerified: true,
    })
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : 'Database check failed',
      },
      { status: 500 },
    )
  }
}
