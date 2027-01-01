import { resolveRequestNow } from '@/lib/clock'
import { getRuntimePool } from '@/lib/db'
import { jsonError, jsonPrivate } from '@/lib/http'
import { MOCK_QR_SIGNATURE_HEADER } from '@/lib/qr-provider'
import { ingestMockProviderEvent } from '@/lib/qr-payments'

export const dynamic = 'force-dynamic'

// Server-to-server mock webhook endpoint: authenticates with HMAC-SHA256 header only.
// No browser Origin check and no session cookie required.
export async function POST(req: Request) {
  try {
    const contentType = req.headers.get('content-type') ?? ''
    if (!contentType.toLowerCase().includes('application/json')) {
      return jsonPrivate(
        { ok: false, code: 'INVALID_INPUT', error: 'Content-Type must be application/json' },
        { status: 400 },
      )
    }

    const rawBody = await req.text()
    const signatureHeader = req.headers.get(MOCK_QR_SIGNATURE_HEADER)
    const result = await ingestMockProviderEvent({
      pool: getRuntimePool(),
      rawBody,
      signatureHeader,
      now: resolveRequestNow(req),
    })

    return jsonPrivate({ ok: true, ...result }, { status: 200 })
  } catch (error) {
    return jsonError(error)
  }
}
