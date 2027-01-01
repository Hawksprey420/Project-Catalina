import crypto from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { requireOrgActionInTx } from './authorization'
import { withPersonOrgTx } from './db'
import { deriveObligationBalance, formatPhpCentavos, parsePhpCentavosInput } from './money'
import { AppError } from './organizations'

export type IssuanceOutcome =
  | 'issued'
  | 'already_issued'
  | 'skipped_inactive'
  | 'invalid'
  | 'failed'

interface ChargeVersionRow {
  id: string
  org_id: string
  family_id: string
  family_code: string
  family_title: string
  term_id: string
  term_label: string
  version_number: number
  currency: 'PHP'
  amount_centavos: number
  accreditation_fact_id: string
  revalidation_fact_id: string
  fee_approval_fact_id: string
  increase_plebiscite_fact_id: string | null
  increase_usg_confirmation_fact_id: string | null
  approved_by_person_id: string
  created_at: string
}

interface EvaluatedTargetRow {
  targetMembershipId: string
  personId: string | null
  displayName: string | null
  membershipStatus: string | null
  outcome: Exclude<IssuanceOutcome, 'issued' | 'failed'> | 'eligible'
  existingObligationId: string | null
  reason: string | null
}

function pgErrCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined
}

function requireNonEmpty(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new AppError('INVALID_INPUT', `${field} is required`, 400)
  }
  return value.trim()
}

function normalizeTargetIds(targetMembershipIds?: string[] | null): string[] | null {
  if (targetMembershipIds === undefined || targetMembershipIds === null) {
    return null
  }
  if (!Array.isArray(targetMembershipIds)) {
    throw new AppError('INVALID_INPUT', 'targetMembershipIds must be an array of strings', 400)
  }
  const unique = new Set<string>()
  for (const raw of targetMembershipIds) {
    if (typeof raw !== 'string') {
      throw new AppError('INVALID_INPUT', 'targetMembershipIds entries must be strings', 400)
    }
    const trimmed = raw.trim()
    if (trimmed) unique.add(trimmed)
  }
  if (unique.size === 0) {
    throw new AppError('INVALID_INPUT', 'Select at least one target membership or omit targetMembershipIds', 400)
  }
  return Array.from(unique).sort()
}

function buildTargetFingerprint(normalizedIds: string[] | null): string {
  if (!normalizedIds) return '*ALL*'
  return crypto.createHash('sha256').update(normalizedIds.join('\n')).digest('hex')
}

async function loadChargeVersionInTx(
  tx: PoolClient,
  orgId: string,
  chargeVersionId: string,
): Promise<ChargeVersionRow> {
  const res = await tx.query(
    `SELECT cv.*, cf.code AS family_code, cf.title AS family_title, t.label AS term_label
     FROM public.charge_versions cv
     JOIN public.charge_families cf ON cf.id = cv.family_id AND cf.org_id = cv.org_id
     JOIN public.terms t ON t.id = cv.term_id AND t.org_id = cv.org_id
     WHERE cv.org_id = $1 AND cv.id = $2`,
    [orgId, chargeVersionId],
  )
  if (!res.rowCount || res.rowCount === 0) {
    throw new AppError('NOT_FOUND', 'Charge version not found in this organization', 404)
  }
  return res.rows[0] as ChargeVersionRow
}

async function assertChargeVersionFactsStillVerifiedInTx(
  tx: PoolClient,
  cv: ChargeVersionRow,
): Promise<void> {
  const requiredFacts: Array<[string, string]> = [
    [cv.accreditation_fact_id, 'accreditation'],
    [cv.revalidation_fact_id, 'revalidation'],
    [cv.fee_approval_fact_id, 'fee_approval'],
  ]
  if (cv.increase_plebiscite_fact_id) {
    requiredFacts.push([cv.increase_plebiscite_fact_id, 'fee_increase_plebiscite'])
  }
  if (cv.increase_usg_confirmation_fact_id) {
    requiredFacts.push([cv.increase_usg_confirmation_fact_id, 'fee_increase_usg_confirmation'])
  }
  for (const [factId, expectedType] of requiredFacts) {
    const check = await tx.query(
      `SELECT 1 FROM public.organization_authority_facts
       WHERE id = $1 AND org_id = $2 AND term_id = $3 AND fact_type = $4 AND status = 'verified'`,
      [factId, cv.org_id, cv.term_id, expectedType],
    )
    if (!check.rowCount || check.rowCount === 0) {
      throw new AppError(
        'CONFLICT',
        `Authority fact ${factId} (${expectedType}) is no longer verified`,
        409,
      )
    }
  }
}

async function evaluateIssuanceTargetsInTx(
  tx: PoolClient,
  params: {
    orgId: string
    chargeVersion: ChargeVersionRow
    targetMembershipIds: string[] | null
  },
): Promise<EvaluatedTargetRow[]> {
  const { orgId, chargeVersion, targetMembershipIds } = params

  const membersRes = targetMembershipIds
    ? await tx.query(
        `SELECT m.id, m.person_id, m.status, p.display_name
         FROM public.memberships m
         JOIN public.people p ON p.id = m.person_id
         WHERE m.org_id = $1 AND m.id = ANY($2::text[])
         ORDER BY m.id ASC`,
        [orgId, targetMembershipIds],
      )
    : await tx.query(
        `SELECT m.id, m.person_id, m.status, p.display_name
         FROM public.memberships m
         JOIN public.people p ON p.id = m.person_id
         WHERE m.org_id = $1
         ORDER BY m.id ASC`,
        [orgId],
      )

  const existingRes = await tx.query(
    `SELECT id, membership_id
     FROM public.obligations
     WHERE org_id = $1 AND family_id = $2 AND term_id = $3`,
    [orgId, chargeVersion.family_id, chargeVersion.term_id],
  )
  const existingByMembership = new Map<string, string>()
  for (const row of existingRes.rows) {
    existingByMembership.set(row.membership_id as string, row.id as string)
  }

  const memberById = new Map<
    string,
    { id: string; person_id: string; status: string; display_name: string }
  >()
  for (const row of membersRes.rows) {
    memberById.set(row.id as string, row)
  }

  const orderedIds = targetMembershipIds ?? Array.from(memberById.keys()).sort()
  const rows: EvaluatedTargetRow[] = []

  for (const membershipId of orderedIds) {
    const member = memberById.get(membershipId)
    if (!member) {
      rows.push({
        targetMembershipId: membershipId,
        personId: null,
        displayName: null,
        membershipStatus: null,
        outcome: 'invalid',
        existingObligationId: null,
        reason: 'Membership not found in this organization',
      })
      continue
    }

    const existingObligationId = existingByMembership.get(membershipId) ?? null
    if (existingObligationId) {
      rows.push({
        targetMembershipId: membershipId,
        personId: member.person_id,
        displayName: member.display_name,
        membershipStatus: member.status,
        outcome: 'already_issued',
        existingObligationId,
        reason: 'Obligation already issued for this family and period',
      })
      continue
    }

    if (member.status !== 'active') {
      rows.push({
        targetMembershipId: membershipId,
        personId: member.person_id,
        displayName: member.display_name,
        membershipStatus: member.status,
        outcome: 'skipped_inactive',
        existingObligationId: null,
        reason: 'Membership is inactive',
      })
      continue
    }

    rows.push({
      targetMembershipId: membershipId,
      personId: member.person_id,
      displayName: member.display_name,
      membershipStatus: member.status,
      outcome: 'eligible',
      existingObligationId: null,
      reason: null,
    })
  }

  return rows
}

function summarizeItemOutcomes(items: Array<{ outcome: string }>) {
  const counts = {
    total: items.length,
    eligible: 0,
    issued: 0,
    alreadyIssued: 0,
    skippedInactive: 0,
    invalid: 0,
    failed: 0,
  }
  for (const item of items) {
    if (item.outcome === 'eligible') counts.eligible += 1
    else if (item.outcome === 'issued') counts.issued += 1
    else if (item.outcome === 'already_issued') counts.alreadyIssued += 1
    else if (item.outcome === 'skipped_inactive') counts.skippedInactive += 1
    else if (item.outcome === 'invalid') counts.invalid += 1
    else if (item.outcome === 'failed') counts.failed += 1
  }
  return counts
}

export async function listOrganizationFeeSetup(params: {
  pool: Pool
  personId: string
  orgId: string
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  return withPersonOrgTx(
    params.pool,
    params.personId,
    orgId,
    async (tx) => {
      await requireOrgActionInTx(tx, {
        personId: params.personId,
        orgId,
        action: 'fee:issue',
        now: params.now,
      })

      const factsRes = await tx.query(
        `SELECT f.id, f.org_id, f.term_id, t.label AS term_label, f.fact_type, f.status, f.reference_code, f.recorded_at
         FROM public.organization_authority_facts f
         JOIN public.terms t ON t.id = f.term_id AND t.org_id = f.org_id
         WHERE f.org_id = $1
         ORDER BY t.starts_at DESC, f.fact_type ASC, f.id ASC`,
        [orgId],
      )
      const familiesRes = await tx.query(
        `SELECT id, org_id, code, title, created_at
         FROM public.charge_families
         WHERE org_id = $1
         ORDER BY code ASC`,
        [orgId],
      )
      const versionsRes = await tx.query(
        `SELECT cv.*, cf.code AS family_code, cf.title AS family_title, t.label AS term_label
         FROM public.charge_versions cv
         JOIN public.charge_families cf ON cf.id = cv.family_id AND cf.org_id = cv.org_id
         JOIN public.terms t ON t.id = cv.term_id AND t.org_id = cv.org_id
         WHERE cv.org_id = $1
         ORDER BY cf.code ASC, cv.version_number DESC`,
        [orgId],
      )
      const termsRes = await tx.query(
        `SELECT id, org_id, label, starts_at, ends_at
         FROM public.terms
         WHERE org_id = $1
         ORDER BY starts_at DESC, id ASC`,
        [orgId],
      )
      const batchesRes = await tx.query(
        `SELECT id, org_id, charge_version_id, operation_key, status, issued_by_person_id, created_at, completed_at
         FROM public.fee_issuance_batches
         WHERE org_id = $1
         ORDER BY created_at DESC, id ASC
         LIMIT 20`,
        [orgId],
      )

      return {
        orgId,
        now: params.now.toISOString(),
        authorityFacts: factsRes.rows,
        families: familiesRes.rows,
        terms: termsRes.rows,
        chargeVersions: versionsRes.rows.map((v) => ({
          ...v,
          formatted_amount: formatPhpCentavos(Number(v.amount_centavos)),
        })),
        recentBatches: batchesRes.rows,
      }
    },
    params.now,
  )
}

export async function createChargeVersion(params: {
  pool: Pool
  actorPersonId: string
  orgId: string
  familyId: string
  termId: string
  amount?: unknown
  amountCentavos?: unknown
  currency?: unknown
  accreditationFactId: string
  revalidationFactId: string
  feeApprovalFactId: string
  increasePlebisciteFactId?: string | null
  increaseUsgConfirmationFactId?: string | null
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  const familyId = requireNonEmpty(params.familyId, 'familyId')
  const termId = requireNonEmpty(params.termId, 'termId')
  const accreditationFactId = requireNonEmpty(params.accreditationFactId, 'accreditationFactId')
  const revalidationFactId = requireNonEmpty(params.revalidationFactId, 'revalidationFactId')
  const feeApprovalFactId = requireNonEmpty(params.feeApprovalFactId, 'feeApprovalFactId')
  const increasePlebisciteFactId =
    typeof params.increasePlebisciteFactId === 'string' && params.increasePlebisciteFactId.trim()
      ? params.increasePlebisciteFactId.trim()
      : null
  const increaseUsgConfirmationFactId =
    typeof params.increaseUsgConfirmationFactId === 'string' &&
    params.increaseUsgConfirmationFactId.trim()
      ? params.increaseUsgConfirmationFactId.trim()
      : null

  const { amountCentavos, currency } = parsePhpCentavosInput({
    amount: params.amount,
    amountCentavos: params.amountCentavos,
    currency: params.currency,
  })

  return withPersonOrgTx(
    params.pool,
    params.actorPersonId,
    orgId,
    async (tx) => {
      await requireOrgActionInTx(tx, {
        personId: params.actorPersonId,
        orgId,
        action: 'fee:issue',
        now: params.now,
      })

      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `catalina_charge_ver:${orgId}:${familyId}`,
      ])

      const verNumRes = await tx.query(
        `SELECT COALESCE(max(version_number), 0)::int + 1 AS next_version
         FROM public.charge_versions
         WHERE org_id = $1 AND family_id = $2`,
        [orgId, familyId],
      )
      const versionNumber = Number(verNumRes.rows[0]?.next_version ?? 1)
      const id = `cv_${crypto.randomUUID().slice(0, 12)}`

      try {
        const res = await tx.query(
          `INSERT INTO public.charge_versions
             (id, org_id, family_id, term_id, version_number, currency, amount_centavos,
              accreditation_fact_id, revalidation_fact_id, fee_approval_fact_id,
              increase_plebiscite_fact_id, increase_usg_confirmation_fact_id,
              approved_by_person_id, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
           RETURNING *`,
          [
            id,
            orgId,
            familyId,
            termId,
            versionNumber,
            currency,
            amountCentavos,
            accreditationFactId,
            revalidationFactId,
            feeApprovalFactId,
            increasePlebisciteFactId,
            increaseUsgConfirmationFactId,
            params.actorPersonId,
            params.now.toISOString(),
          ],
        )
        const row = res.rows[0]
        return {
          ...row,
          formatted_amount: formatPhpCentavos(Number(row.amount_centavos)),
        }
      } catch (error) {
        const code = pgErrCode(error)
        if (code === '23505') {
          throw new AppError(
            'CONFLICT',
            'A charge version already exists for this family and period',
            409,
          )
        }
        if (code === 'P0001') {
          throw new AppError(
            'INVALID_INPUT',
            error instanceof Error ? error.message : 'Authority evidence validation failed',
            400,
          )
        }
        if (code === '23503') {
          throw new AppError(
            'INVALID_INPUT',
            'Charge family, term, or authority fact does not belong to this organization',
            400,
          )
        }
        if (code === '42501') {
          throw new AppError('FORBIDDEN', 'Access denied for this organization action', 403)
        }
        throw error
      }
    },
    params.now,
  )
}

export async function previewFeeIssuance(params: {
  pool: Pool
  actorPersonId: string
  orgId: string
  chargeVersionId: string
  targetMembershipIds?: string[] | null
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  const chargeVersionId = requireNonEmpty(params.chargeVersionId, 'chargeVersionId')
  const targetMembershipIds = normalizeTargetIds(params.targetMembershipIds)

  return withPersonOrgTx(
    params.pool,
    params.actorPersonId,
    orgId,
    async (tx) => {
      await requireOrgActionInTx(tx, {
        personId: params.actorPersonId,
        orgId,
        action: 'fee:issue',
        now: params.now,
      })

      const chargeVersion = await loadChargeVersionInTx(tx, orgId, chargeVersionId)
      await assertChargeVersionFactsStillVerifiedInTx(tx, chargeVersion)

      const rows = await evaluateIssuanceTargetsInTx(tx, {
        orgId,
        chargeVersion,
        targetMembershipIds,
      })
      const counts = summarizeItemOutcomes(rows)

      return {
        orgId,
        now: params.now.toISOString(),
        chargeVersion: {
          ...chargeVersion,
          formatted_amount: formatPhpCentavos(Number(chargeVersion.amount_centavos)),
        },
        counts: {
          total: counts.total,
          eligible: counts.eligible,
          alreadyIssued: counts.alreadyIssued,
          skippedInactive: counts.skippedInactive,
          invalid: counts.invalid,
        },
        rows,
      }
    },
    params.now,
  )
}

export async function commitFeeIssuance(params: {
  pool: Pool
  actorPersonId: string
  orgId: string
  chargeVersionId: string
  operationKey: string
  targetMembershipIds?: string[] | null
  now: Date
  _injectFailureOnMembershipId?: string
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  const chargeVersionId = requireNonEmpty(params.chargeVersionId, 'chargeVersionId')
  const operationKey = requireNonEmpty(params.operationKey, 'operationKey')
  const targetMembershipIds = normalizeTargetIds(params.targetMembershipIds)
  const targetFingerprint = buildTargetFingerprint(targetMembershipIds)

  return withPersonOrgTx(
    params.pool,
    params.actorPersonId,
    orgId,
    async (tx) => {
      await requireOrgActionInTx(tx, {
        personId: params.actorPersonId,
        orgId,
        action: 'fee:issue',
        now: params.now,
      })

      const chargeVersion = await loadChargeVersionInTx(tx, orgId, chargeVersionId)
      await assertChargeVersionFactsStillVerifiedInTx(tx, chargeVersion)

      // Serialize concurrent retries sharing the same (orgId, operationKey).
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `catalina_fee_batch:${orgId}:${operationKey}`,
      ])

      const existingBatchRes = await tx.query(
        `SELECT * FROM public.fee_issuance_batches
         WHERE org_id = $1 AND operation_key = $2
         FOR UPDATE`,
        [orgId, operationKey],
      )

      let batch: {
        id: string
        org_id: string
        charge_version_id: string
        operation_key: string
        target_fingerprint: string
        status: string
        issued_by_person_id: string
        created_at: string
        completed_at: string | null
      }

      if (existingBatchRes.rowCount && existingBatchRes.rowCount > 0) {
        batch = existingBatchRes.rows[0]
        if (
          batch.charge_version_id !== chargeVersionId ||
          batch.target_fingerprint !== targetFingerprint
        ) {
          throw new AppError(
            'CONFLICT',
            'Operation key was already used with a different charge version or target roster',
            409,
          )
        }

        const storedItemsRes = await tx.query(
          `SELECT * FROM public.fee_issuance_batch_items
           WHERE org_id = $1 AND batch_id = $2
           ORDER BY target_membership_id ASC`,
          [orgId, batch.id],
        )

        if (batch.status === 'completed') {
          const counts = summarizeItemOutcomes(storedItemsRes.rows)
          return {
            idempotent: true,
            batch,
            chargeVersion: {
              ...chargeVersion,
              formatted_amount: formatPhpCentavos(Number(chargeVersion.amount_centavos)),
            },
            counts,
            items: storedItemsRes.rows,
          }
        }

        // Partial batch retry: re-evaluate and retry only previously failed items.
        const failedItems = storedItemsRes.rows.filter((item) => item.outcome === 'failed')
        const failedIds = failedItems.map((item) => item.target_membership_id as string)
        const reEvaluated =
          failedIds.length > 0
            ? await evaluateIssuanceTargetsInTx(tx, {
                orgId,
                chargeVersion,
                targetMembershipIds: failedIds,
              })
            : []

        let hasFailures = false
        for (let i = 0; i < reEvaluated.length; i++) {
          const row = reEvaluated[i]
          const existingItem = failedItems.find(
            (fi) => fi.target_membership_id === row.targetMembershipId,
          )
          if (!existingItem) continue

          const outcomeResult = await processSingleTargetInSavepoint(tx, {
            savepointName: `sp_retry_${i}`,
            orgId,
            chargeVersion,
            actorPersonId: params.actorPersonId,
            now: params.now,
            target: row,
            injectFailure: params._injectFailureOnMembershipId === row.targetMembershipId,
          })
          if (outcomeResult.outcome === 'failed') hasFailures = true

          await tx.query(
            `UPDATE public.fee_issuance_batch_items
             SET outcome = $2, obligation_id = $3, reason = $4, recorded_at = $5
             WHERE id = $1 AND org_id = $6`,
            [
              existingItem.id,
              outcomeResult.outcome,
              outcomeResult.obligationId,
              outcomeResult.reason,
              params.now.toISOString(),
              orgId,
            ],
          )
        }

        const nextStatus = hasFailures ? 'partial' : 'completed'
        const updatedBatchRes = await tx.query(
          `UPDATE public.fee_issuance_batches
           SET status = $2, completed_at = $3
           WHERE id = $1 AND org_id = $4
           RETURNING *`,
          [batch.id, nextStatus, nextStatus === 'completed' ? params.now.toISOString() : null, orgId],
        )
        const finalItemsRes = await tx.query(
          `SELECT * FROM public.fee_issuance_batch_items
           WHERE org_id = $1 AND batch_id = $2
           ORDER BY target_membership_id ASC`,
          [orgId, batch.id],
        )
        return {
          idempotent: false,
          batch: updatedBatchRes.rows[0],
          chargeVersion: {
            ...chargeVersion,
            formatted_amount: formatPhpCentavos(Number(chargeVersion.amount_centavos)),
          },
          counts: summarizeItemOutcomes(finalItemsRes.rows),
          items: finalItemsRes.rows,
        }
      }

      const batchId = `batch_${crypto.randomUUID().slice(0, 12)}`
      const insertedBatchRes = await tx.query(
        `INSERT INTO public.fee_issuance_batches
           (id, org_id, charge_version_id, operation_key, target_fingerprint, status, issued_by_person_id, created_at)
         VALUES ($1, $2, $3, $4, $5, 'in_progress', $6, $7)
         RETURNING *`,
        [
          batchId,
          orgId,
          chargeVersionId,
          operationKey,
          targetFingerprint,
          params.actorPersonId,
          params.now.toISOString(),
        ],
      )
      batch = insertedBatchRes.rows[0]

      const evaluated = await evaluateIssuanceTargetsInTx(tx, {
        orgId,
        chargeVersion,
        targetMembershipIds,
      })

      let hasFailures = false
      for (let i = 0; i < evaluated.length; i++) {
        const target = evaluated[i]
        const outcomeResult = await processSingleTargetInSavepoint(tx, {
          savepointName: `sp_item_${i}`,
          orgId,
          chargeVersion,
          actorPersonId: params.actorPersonId,
          now: params.now,
          target,
          injectFailure: params._injectFailureOnMembershipId === target.targetMembershipId,
        })
        if (outcomeResult.outcome === 'failed') hasFailures = true

        const itemId = `bitem_${crypto.randomUUID().slice(0, 12)}`
        await tx.query(
          `INSERT INTO public.fee_issuance_batch_items
             (id, org_id, batch_id, target_membership_id, outcome, obligation_id, reason, recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            itemId,
            orgId,
            batch.id,
            target.targetMembershipId,
            outcomeResult.outcome,
            outcomeResult.obligationId,
            outcomeResult.reason,
            params.now.toISOString(),
          ],
        )
      }

      const finalStatus = hasFailures ? 'partial' : 'completed'
      const updatedBatchRes = await tx.query(
        `UPDATE public.fee_issuance_batches
         SET status = $2, completed_at = $3
         WHERE id = $1 AND org_id = $4
         RETURNING *`,
        [batch.id, finalStatus, finalStatus === 'completed' ? params.now.toISOString() : null, orgId],
      )
      const finalItemsRes = await tx.query(
        `SELECT * FROM public.fee_issuance_batch_items
         WHERE org_id = $1 AND batch_id = $2
         ORDER BY target_membership_id ASC`,
        [orgId, batch.id],
      )

      return {
        idempotent: false,
        batch: updatedBatchRes.rows[0],
        chargeVersion: {
          ...chargeVersion,
          formatted_amount: formatPhpCentavos(Number(chargeVersion.amount_centavos)),
        },
        counts: summarizeItemOutcomes(finalItemsRes.rows),
        items: finalItemsRes.rows,
      }
    },
    params.now,
  )
}

async function processSingleTargetInSavepoint(
  tx: PoolClient,
  params: {
    savepointName: string
    orgId: string
    chargeVersion: ChargeVersionRow
    actorPersonId: string
    now: Date
    target: EvaluatedTargetRow
    injectFailure: boolean
  },
): Promise<{ outcome: Exclude<IssuanceOutcome, 'eligible'>; obligationId: string | null; reason: string | null }> {
  const { target, chargeVersion } = params
  if (target.outcome === 'already_issued') {
    return {
      outcome: 'already_issued',
      obligationId: target.existingObligationId,
      reason: target.reason,
    }
  }
  if (target.outcome === 'skipped_inactive') {
    return { outcome: 'skipped_inactive', obligationId: null, reason: target.reason }
  }
  if (target.outcome === 'invalid') {
    return { outcome: 'invalid', obligationId: null, reason: target.reason }
  }

  await tx.query(`SAVEPOINT ${params.savepointName}`)
  try {
    if (params.injectFailure) {
      throw new Error('Injected row issuance failure')
    }
    const newId = `obl_${crypto.randomUUID().slice(0, 12)}`
    const insertRes = await tx.query(
      `INSERT INTO public.obligations
         (id, org_id, family_id, term_id, charge_version_id, membership_id,
          currency, amount_centavos, issued_by_person_id, issued_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (org_id, family_id, term_id, membership_id) DO NOTHING
       RETURNING id`,
      [
        newId,
        params.orgId,
        chargeVersion.family_id,
        chargeVersion.term_id,
        chargeVersion.id,
        target.targetMembershipId,
        chargeVersion.currency,
        chargeVersion.amount_centavos,
        params.actorPersonId,
        params.now.toISOString(),
      ],
    )
    if (insertRes.rowCount && insertRes.rowCount > 0) {
      await tx.query(`RELEASE SAVEPOINT ${params.savepointName}`)
      return {
        outcome: 'issued',
        obligationId: insertRes.rows[0].id as string,
        reason: null,
      }
    }

    const existingRes = await tx.query(
      `SELECT id FROM public.obligations
       WHERE org_id = $1 AND family_id = $2 AND term_id = $3 AND membership_id = $4`,
      [params.orgId, chargeVersion.family_id, chargeVersion.term_id, target.targetMembershipId],
    )
    await tx.query(`RELEASE SAVEPOINT ${params.savepointName}`)
    return {
      outcome: 'already_issued',
      obligationId: (existingRes.rows[0]?.id as string) ?? null,
      reason: 'Obligation was issued concurrently by another batch',
    }
  } catch (error) {
    await tx.query(`ROLLBACK TO SAVEPOINT ${params.savepointName}`)
    await tx.query(`RELEASE SAVEPOINT ${params.savepointName}`)
    const isKnownMessage =
      pgErrCode(error) === 'P0001' ||
      (error instanceof Error && error.message === 'Injected row issuance failure')
    return {
      outcome: 'failed',
      obligationId: null,
      reason: isKnownMessage && error instanceof Error ? error.message : 'Row issuance failed',
    }
  }
}

export async function getMemberOwnBalances(params: {
  pool: Pool
  personId: string
  orgId: string
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  return withPersonOrgTx(
    params.pool,
    params.personId,
    orgId,
    async (tx) => {
      await requireOrgActionInTx(tx, {
        personId: params.personId,
        orgId,
        action: 'dues:view_self',
        now: params.now,
      })

      const res = await tx.query(
        `SELECT o.id, o.org_id, o.family_id, cf.code AS family_code, cf.title AS family_title,
                o.term_id, t.label AS term_label, o.charge_version_id, cv.version_number,
                o.membership_id, o.currency, o.amount_centavos, o.issued_at,
                COALESCE(a.amount_centavos, 0)::int AS allocated_centavos,
                public.count_open_reviews_for_obligation(o.org_id, o.id)::int AS pending_review_count,
                r.id AS receipt_id, r.receipt_number
         FROM public.obligations o
         JOIN public.memberships m ON m.id = o.membership_id AND m.org_id = o.org_id
         JOIN public.charge_families cf ON cf.id = o.family_id AND cf.org_id = o.org_id
         JOIN public.terms t ON t.id = o.term_id AND t.org_id = o.org_id
         JOIN public.charge_versions cv ON cv.id = o.charge_version_id AND cv.org_id = o.org_id
         LEFT JOIN public.allocations a ON a.obligation_id = o.id AND a.org_id = o.org_id
         LEFT JOIN public.receipts r ON r.obligation_id = o.id AND r.org_id = o.org_id
         WHERE o.org_id = $1 AND m.person_id = $2
         ORDER BY t.starts_at DESC, cf.code ASC, o.id ASC`,
        [orgId, params.personId],
      )

      const obligations = res.rows.map((row) => {
        const balance = deriveObligationBalance({
          originalAmountCentavos: Number(row.amount_centavos),
          allocatedCentavos: Number(row.allocated_centavos),
          pendingReviewCount: Number(row.pending_review_count),
        })
        return {
          id: row.id as string,
          orgId: row.org_id as string,
          familyId: row.family_id as string,
          familyCode: row.family_code as string,
          familyTitle: row.family_title as string,
          termId: row.term_id as string,
          termLabel: row.term_label as string,
          chargeVersionId: row.charge_version_id as string,
          versionNumber: Number(row.version_number),
          membershipId: row.membership_id as string,
          currency: row.currency as 'PHP',
          originalAmountCentavos: balance.originalAmountCentavos,
          allocatedCentavos: balance.allocatedCentavos,
          balanceCentavos: balance.balanceCentavos,
          pendingReviewCount: balance.pendingReviewCount,
          status: balance.status,
          receiptId: (row.receipt_id as string | null) ?? null,
          receiptNumber: (row.receipt_number as string | null) ?? null,
          formattedOriginal: formatPhpCentavos(balance.originalAmountCentavos),
          formattedAllocated: formatPhpCentavos(balance.allocatedCentavos),
          formattedBalance: formatPhpCentavos(balance.balanceCentavos),
          issuedAt: row.issued_at as string,
        }
      })

      const totalOriginalCentavos = obligations.reduce((sum, o) => sum + o.originalAmountCentavos, 0)
      const totalAllocatedCentavos = obligations.reduce((sum, o) => sum + o.allocatedCentavos, 0)
      const totalBalanceCentavos = obligations.reduce((sum, o) => sum + o.balanceCentavos, 0)
      const totalPendingReviewCount = obligations.reduce((sum, o) => sum + o.pendingReviewCount, 0)

      return {
        orgId,
        personId: params.personId,
        now: params.now.toISOString(),
        currency: 'PHP' as const,
        summary: {
          obligationCount: obligations.length,
          totalOriginalCentavos,
          totalAllocatedCentavos,
          totalBalanceCentavos,
          totalPendingReviewCount,
          formattedOriginal: formatPhpCentavos(totalOriginalCentavos),
          formattedAllocated: formatPhpCentavos(totalAllocatedCentavos),
          formattedBalance: formatPhpCentavos(totalBalanceCentavos),
        },
        obligations,
      }
    },
    params.now,
  )
}
