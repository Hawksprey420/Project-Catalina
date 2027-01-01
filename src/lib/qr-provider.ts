import crypto from 'node:crypto'
import { loadLocalEnvFile } from './db'
import { AppError } from './organizations'

export const MOCK_QR_PROVIDER = 'catalina_mock_qr' as const
export const SYSTEM_QR_MOCK_PERSON_ID = 'SYSTEM_QR_MOCK' as const
export const MOCK_QR_SIGNATURE_HEADER = 'x-catalina-mock-signature' as const

export type MockProviderOutcome = 'paid' | 'failed' | 'expired'

export interface MockProviderEventPayload {
  eventId: string
  provider: string
  providerAccountRef: string
  providerPaymentId: string
  attemptId: string
  orgId: string
  internalRef: string
  outcome: MockProviderOutcome
  amountCentavos: number
  currency: string
  occurredAt: string
}

// Local-only synthetic HMAC signing keys, isolated per merchant account ref.
// Never use real PayMongo or production secrets here.
function getMockAccountSecret(providerAccountRef: string): string | null {
  loadLocalEnvFile()
  if (providerAccountRef === 'mock_acct_org_a') {
    return process.env.MOCK_QR_SECRET_ORG_A || 'synthetic-local-only-mock-qr-key-org-a-01f'
  }
  if (providerAccountRef === 'mock_acct_org_b') {
    return process.env.MOCK_QR_SECRET_ORG_B || 'synthetic-local-only-mock-qr-key-org-b-01f'
  }
  return null
}

export function canonicalizeMockEvent(payload: MockProviderEventPayload): string {
  return JSON.stringify({
    amountCentavos: payload.amountCentavos,
    attemptId: payload.attemptId,
    currency: payload.currency,
    eventId: payload.eventId,
    internalRef: payload.internalRef,
    occurredAt: payload.occurredAt,
    orgId: payload.orgId,
    outcome: payload.outcome,
    provider: payload.provider,
    providerAccountRef: payload.providerAccountRef,
    providerPaymentId: payload.providerPaymentId,
  })
}

export function signMockProviderEvent(providerAccountRef: string, rawBody: string): string {
  const secret = getMockAccountSecret(providerAccountRef)
  if (!secret) {
    throw new AppError('FORBIDDEN', 'Unknown mock provider account reference', 403)
  }
  return crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')
}

export function verifyMockProviderEventSignature(
  providerAccountRef: string,
  rawBody: string,
  signatureHeader: string | null | undefined,
): boolean {
  if (!signatureHeader || typeof signatureHeader !== 'string') return false
  const cleaned = signatureHeader.trim().toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(cleaned)) return false
  const secret = getMockAccountSecret(providerAccountRef)
  if (!secret) return false

  const expectedHex = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')
  const providedBuf = Buffer.from(cleaned, 'hex')
  const expectedBuf = Buffer.from(expectedHex, 'hex')
  if (providedBuf.length !== expectedBuf.length) return false
  return crypto.timingSafeEqual(providedBuf, expectedBuf)
}

export function buildSimulatedQrDisplay(internalRef: string, amountCentavos: number): {
  label: string
  patternRows: string[]
  altText: string
  scannable: false
} {
  const digest = crypto
    .createHash('sha256')
    .update(`NON-SCANNABLE-SIMULATED-QR:${internalRef}:${amountCentavos}`, 'utf8')
    .digest('hex')
  // Explicitly 9x9 decorative block grid without QR finder squares so no scanner treats it as live.
  const rows: string[] = []
  for (let r = 0; r < 9; r++) {
    let row = ''
    for (let c = 0; c < 9; c++) {
      const idx = (r * 9 + c) % digest.length
      const val = Number.parseInt(digest[idx], 16)
      if ((r === 0 || r === 8) && (c === 0 || c === 8)) {
        row += 'SIM'[c % 3]
      } else {
        row += val % 2 === 0 ? '#' : '.'
      }
    }
    rows.push(row)
  }
  const pesos = (amountCentavos / 100).toFixed(2)
  return {
    label: 'Simulated QR Only (Non-Scannable Test Pattern)',
    patternRows: rows,
    altText: `Non-scannable synthetic QR placeholder for internal reference ${internalRef}, amount PHP ${pesos}. Do not scan with any banking or e-wallet app.`,
    scannable: false,
  }
}
