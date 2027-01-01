import { AppError } from './organizations'

export const ALLOWED_CURRENCY = 'PHP' as const
export const MAX_AMOUNT_CENTAVOS = 100_000_000 // PHP 1,000,000.00 ceiling for synthetic Phase 01 charges.

const STRICT_PHP_MAJOR_PATTERN = /^\d+(?:\.(\d{1,2}))?$/

export function parsePhpCurrency(currency: unknown): typeof ALLOWED_CURRENCY {
  if (typeof currency !== 'string' || currency.trim() !== ALLOWED_CURRENCY) {
    throw new AppError('INVALID_INPUT', 'Currency must be exactly PHP', 400)
  }
  return ALLOWED_CURRENCY
}

function parseMajorUnitsToCentavos(rawAmount: unknown): number {
  if (typeof rawAmount !== 'string') {
    throw new AppError(
      'INVALID_INPUT',
      'amount must be a decimal PHP string (use safe-integer amountCentavos for numeric input)',
      400,
    )
  }
  const text = rawAmount.trim()

  if (!text) {
    throw new AppError('INVALID_INPUT', 'Amount is required and cannot be blank', 400)
  }

  const match = STRICT_PHP_MAJOR_PATTERN.exec(text)
  if (!match) {
    throw new AppError(
      'INVALID_INPUT',
      'Amount must be a positive PHP decimal with at most 2 decimal places (no symbols, commas, or scientific notation)',
      400,
    )
  }

  const [pesoPart, fracPart = ''] = text.split('.')
  const pesos = BigInt(pesoPart)
  const centavosPart = BigInt(fracPart.padEnd(2, '0'))
  const total = pesos * BigInt(100) + centavosPart
  if (total <= BigInt(0)) {
    throw new AppError('INVALID_INPUT', 'Amount must be greater than zero', 400)
  }
  if (total > BigInt(MAX_AMOUNT_CENTAVOS)) {
    throw new AppError('INVALID_INPUT', 'Amount exceeds maximum allowed synthetic charge limit', 400)
  }
  return Number(total)
}

function parseExactCentavos(rawCentavos: unknown): number {
  if (
    typeof rawCentavos !== 'number' ||
    !Number.isSafeInteger(rawCentavos) ||
    rawCentavos <= 0 ||
    rawCentavos > MAX_AMOUNT_CENTAVOS
  ) {
    throw new AppError(
      'INVALID_INPUT',
      'amountCentavos must be a positive integer within the allowed limit',
      400,
    )
  }
  return rawCentavos
}

export function parsePhpCentavosInput(input: {
  amount?: unknown
  amountCentavos?: unknown
  currency?: unknown
}): { amountCentavos: number; currency: typeof ALLOWED_CURRENCY } {
  const currency = parsePhpCurrency(input.currency)
  const hasAmount = input.amount !== undefined && input.amount !== null
  const hasCentavos = input.amountCentavos !== undefined && input.amountCentavos !== null

  if (!hasAmount && !hasCentavos) {
    throw new AppError('INVALID_INPUT', 'A positive PHP amount is required (blank is not zero)', 400)
  }

  const fromAmount = hasAmount ? parseMajorUnitsToCentavos(input.amount) : null
  const fromCentavos = hasCentavos ? parseExactCentavos(input.amountCentavos) : null

  if (fromAmount !== null && fromCentavos !== null && fromAmount !== fromCentavos) {
    throw new AppError('INVALID_INPUT', 'amount and amountCentavos do not match', 400)
  }

  return {
    amountCentavos: (fromAmount ?? fromCentavos) as number,
    currency,
  }
}

export function formatPhpCentavos(centavos: number): string {
  const sign = centavos < 0 ? '-' : ''
  const abs = Math.abs(Math.trunc(centavos))
  const pesos = Math.floor(abs / 100)
  const remainder = String(abs % 100).padStart(2, '0')
  return `${sign}\u20B1${pesos.toLocaleString('en-US')}.${remainder}`
}

export interface ObligationBalance {
  originalAmountCentavos: number
  allocatedCentavos: number
  balanceCentavos: number
  pendingReviewCount: number
  status: 'open' | 'settled'
}

export function deriveObligationBalance(params: {
  originalAmountCentavos: number
  allocatedCentavos: number
  pendingReviewCount: number
}): ObligationBalance {
  const { originalAmountCentavos, allocatedCentavos, pendingReviewCount } = params
  if (!Number.isSafeInteger(originalAmountCentavos) || originalAmountCentavos <= 0) {
    throw new AppError('INVALID_INPUT', 'Invalid original obligation amount', 400)
  }
  if (
    !Number.isSafeInteger(allocatedCentavos) ||
    allocatedCentavos < 0 ||
    allocatedCentavos > originalAmountCentavos
  ) {
    throw new AppError('INVALID_INPUT', 'Invalid allocation total for obligation', 400)
  }
  if (!Number.isSafeInteger(pendingReviewCount) || pendingReviewCount < 0) {
    throw new AppError('INVALID_INPUT', 'Invalid pending review count', 400)
  }
  const balanceCentavos = originalAmountCentavos - allocatedCentavos
  return {
    originalAmountCentavos,
    allocatedCentavos,
    balanceCentavos,
    pendingReviewCount,
    status: balanceCentavos === 0 ? 'settled' : 'open',
  }
}
