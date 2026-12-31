import { getRuntimePool } from '@/lib/db'
import { PRIVATE_NO_STORE_HEADERS, jsonError, jsonPrivate } from '@/lib/http'
import { exportOrganizationTreasurySummary } from '@/lib/organizations'
import { resolveSessionContext } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function GET(
  req: Request,
  context: { params: Promise<{ orgId: string }> },
) {
  try {
    const ctx = await resolveSessionContext(req)
    if (!ctx) {
      return jsonPrivate({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 })
    }
    const { orgId } = await context.params
    const data = await exportOrganizationTreasurySummary({
      pool: getRuntimePool(),
      personId: ctx.person.id,
      orgId,
      now: ctx.now,
    })

    const format = new URL(req.url).searchParams.get('format')
    if (format === 'json') {
      return jsonPrivate({ ok: true, ...data })
    }

    return new Response(data.csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${data.filename}"`,
        ...PRIVATE_NO_STORE_HEADERS,
      },
    })
  } catch (error) {
    return jsonError(error)
  }
}
