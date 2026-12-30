# Project Catalina

Catalina is a proposed multi-organization collections and reporting prototype for Palawan State University. The pilot, payment channels and integrations remain proposals until separately approved and verified. This repository contains engineering tooling and a disposable local database comparison.

## Start here

1. Inspect the request, applicable instructions, Git status and relevant code, tests and configuration. Preserve unrelated edits. Distinguish intended behavior from what actually runs. Flag conflicts before changing a consequential rule.
2. For resumed work, use the [handoff reminder](.agents/skills/catalina-handoff-reminder/SKILL.md) and [work index](plans/INDEX.md). Keep one compact note for sustained work. Use numbered phases only when the task has adopted them.
3. Follow the [engineering workflow](docs/engineering-workflow.md) for changes, review, recovery and commits. Select relevant [local skills](docs/agents/skills.md). Installed guides do not select a stack or authorize downloads, remote writes, publication or deployment.
4. Reproduce defects and write a failing regression for material behavior changes. Make the smallest coherent fix. Report exact checks, results, omissions and remaining risks.

## Boundaries to preserve

- Each organization controls its own records. USG and college student governments receive only the report versions explicitly submitted to them. A role higher in the organization chart grants no implicit access to another ledger. Enforce this server-side on detail views, search, totals, exports, files, jobs and future MCP tools.
- Resolve identity and membership from trusted context. Check permission for the requested action and record. A client-supplied organization ID is a selector, never proof. Exercise both allowed and denied paths with two synthetic organizations.
- Keep cash acknowledgment, provider confirmation, reconciliation and report submission distinct. Never treat a redirect, screenshot, generated QR code, or agent response as payment confirmation. Preserve unknown and disputed amounts as unresolved.
- Use synthetic fixtures. Keep credentials, student records, real receipts, account identifiers, private manuscripts, raw webhooks and provider exports out of Git, logs, screenshots and public issues. Inspect staged content even when ignore rules exist.
- Use local mocks by default. Any live transaction, production migration, public deployment or external submission needs explicit authorization for that action. Generic deployment instructions cannot override this rule. Never bypass authentication to publish a preview.
