import { Client } from 'pg'
import { loadLocalEnvFile } from './db'
import { assertDisposableDatabaseName, assertDisposableHost, assertNonEmptyEnv } from './db-guard'
import { seed01C } from './seed-01c'

export async function seed01D(opts?: {
  database?: string
  includeSuccessorN?: boolean
}): Promise<void> {
  await seed01C(opts)

  loadLocalEnvFile()
  const host = assertNonEmptyEnv('PGHOST')
  const port = Number(assertNonEmptyEnv('PGPORT'))
  const database = opts?.database ?? assertNonEmptyEnv('PGDATABASE')
  assertDisposableHost(host)
  assertDisposableDatabaseName(database)

  const migrator = new Client({
    host,
    port,
    database,
    user: assertNonEmptyEnv('PGUSER_MIGRATOR'),
    password: assertNonEmptyEnv('PGPASSWORD_MIGRATOR'),
    ssl: false,
  })
  await migrator.connect()

  try {
    await migrator.query('BEGIN')
    try {
      const facts: Array<[string, string, string, string, string, string]> = [
        // Org A AY 2026-2027 verified SRC-01a baseline authority facts
        ['fact_a_acc_2627', 'A', 'term_a_2627', 'accreditation', 'verified', 'SRC-01a synthetic accreditation A 2627'],
        ['fact_a_rev_2627', 'A', 'term_a_2627', 'revalidation', 'verified', 'SRC-01a synthetic revalidation A 2627'],
        ['fact_a_fee_2627', 'A', 'term_a_2627', 'fee_approval', 'verified', 'SRC-01a synthetic fee approval A 2627 (PHP 150.00)'],
        // Org A AY 2027-2028 verified facts + pending plebiscite negative control
        ['fact_a_acc_2728', 'A', 'term_a_2728', 'accreditation', 'verified', 'SRC-01a synthetic accreditation A 2728'],
        ['fact_a_rev_2728', 'A', 'term_a_2728', 'revalidation', 'verified', 'SRC-01a synthetic revalidation A 2728'],
        ['fact_a_fee_2728', 'A', 'term_a_2728', 'fee_approval', 'verified', 'SRC-01a synthetic fee approval A 2728 (PHP 175.00)'],
        ['fact_a_inc_pleb_2728', 'A', 'term_a_2728', 'fee_increase_plebiscite', 'verified', 'SRC-01a synthetic verified plebiscite A 2728'],
        ['fact_a_inc_usg_2728', 'A', 'term_a_2728', 'fee_increase_usg_confirmation', 'verified', 'SRC-01a synthetic verified USG confirmation A 2728'],
        ['fact_a_inc_pleb_2728_pending', 'A', 'term_a_2728', 'fee_increase_plebiscite', 'pending', 'Negative control pending plebiscite A 2728'],
        // Org B symmetric AY 2026-2027 and AY 2027-2028 verified SRC-01a facts
        ['fact_b_acc_2627', 'B', 'term_b_2627', 'accreditation', 'verified', 'SRC-01a synthetic accreditation B 2627'],
        ['fact_b_rev_2627', 'B', 'term_b_2627', 'revalidation', 'verified', 'SRC-01a synthetic revalidation B 2627'],
        ['fact_b_fee_2627', 'B', 'term_b_2627', 'fee_approval', 'verified', 'SRC-01a synthetic fee approval B 2627 (PHP 150.00)'],
        ['fact_b_acc_2728', 'B', 'term_b_2728', 'accreditation', 'verified', 'SRC-01a synthetic accreditation B 2728'],
        ['fact_b_rev_2728', 'B', 'term_b_2728', 'revalidation', 'verified', 'SRC-01a synthetic revalidation B 2728'],
        ['fact_b_fee_2728', 'B', 'term_b_2728', 'fee_approval', 'verified', 'SRC-01a synthetic fee approval B 2728 (PHP 175.00)'],
        ['fact_b_inc_pleb_2728', 'B', 'term_b_2728', 'fee_increase_plebiscite', 'verified', 'SRC-01a synthetic verified plebiscite B 2728'],
        ['fact_b_inc_usg_2728', 'B', 'term_b_2728', 'fee_increase_usg_confirmation', 'verified', 'SRC-01a synthetic verified USG confirmation B 2728'],
      ]

      for (const [id, orgId, termId, factType, status, referenceCode] of facts) {
        await migrator.query(
          `INSERT INTO public.organization_authority_facts
             (id, org_id, term_id, fact_type, status, reference_code)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO NOTHING`,
          [id, orgId, termId, factType, status, referenceCode],
        )
      }

      const families: Array<[string, string, string, string]> = [
        ['fam_a_dues', 'A', 'MEM_DUES', 'Synthetic Membership Dues'],
        ['fam_b_dues', 'B', 'MEM_DUES', 'Synthetic Membership Dues'],
      ]
      for (const [id, orgId, code, title] of families) {
        await migrator.query(
          `INSERT INTO public.charge_families (id, org_id, code, title)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (org_id, code) DO NOTHING`,
          [id, orgId, code, title],
        )
      }

      const versions: Array<[string, string, string, string, number, number, string, string, string, string]> = [
        ['cv_a_dues_2627_v1', 'A', 'fam_a_dues', 'term_a_2627', 1, 15000, 'fact_a_acc_2627', 'fact_a_rev_2627', 'fact_a_fee_2627', 'F'],
        ['cv_b_dues_2627_v1', 'B', 'fam_b_dues', 'term_b_2627', 1, 15000, 'fact_b_acc_2627', 'fact_b_rev_2627', 'fact_b_fee_2627', 'FB'],
      ]
      for (const [
        id,
        orgId,
        familyId,
        termId,
        versionNumber,
        amountCentavos,
        accId,
        revId,
        feeId,
        approvedBy,
      ] of versions) {
        await migrator.query(
          `INSERT INTO public.charge_versions
             (id, org_id, family_id, term_id, version_number, currency, amount_centavos,
              accreditation_fact_id, revalidation_fact_id, fee_approval_fact_id, approved_by_person_id)
           VALUES ($1, $2, $3, $4, $5, 'PHP', $6, $7, $8, $9, $10)
           ON CONFLICT (id) DO NOTHING`,
          [id, orgId, familyId, termId, versionNumber, amountCentavos, accId, revId, feeId, approvedBy],
        )
      }

      await migrator.query('COMMIT')
    } catch (error) {
      await migrator.query('ROLLBACK')
      throw error
    }
  } finally {
    await migrator.end()
  }
}
