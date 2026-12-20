# Local skills

Start with [AGENTS.md](../../AGENTS.md). Open only the guide needed for the task. If a tool is unavailable, report the missing check. Never infer that a provider is configured from this list.

| Task | Guide |
| --- | --- |
| General design review | [antislop](../../.agents/skills/antislop/SKILL.md) |
| Code clarity and comments | [antislop-code](../../.agents/skills/antislop-code/SKILL.md) |
| Interface copy | [antislop-copywriting](../../.agents/skills/antislop-copywriting/SKILL.md) |
| Accessibility and contrast | [antislop-human](../../.agents/skills/antislop-human/SKILL.md) |
| Mobile reflow | [antislop-layoutmobile](../../.agents/skills/antislop-layoutmobile/SKILL.md) |
| Visual hierarchy and controls | [antislop-ui](../../.agents/skills/antislop-ui/SKILL.md) |
| Resume work | [catalina-handoff-reminder](../../.agents/skills/catalina-handoff-reminder/SKILL.md) |
| Numbered phases and validation | [catalina-phase-handoff](../../.agents/skills/catalina-phase-handoff/SKILL.md) |
| Commit messages | [conventional-commits](../../.agents/skills/conventional-commits/SKILL.md) |
| Vercel only when selected and authorized | [deploy-to-vercel](../../.agents/skills/deploy-to-vercel/SKILL.md) |
| Browser platform research | [modern-web-guidance](../../.agents/skills/modern-web-guidance/SKILL.md) |
| Spacing, typography and hierarchy | [refactoring-ui](../../.agents/skills/refactoring-ui/SKILL.md) |
| Browser checks with Playwright | [senior-frontend](../../.agents/skills/senior-frontend/SKILL.md) |
| Supabase services only when selected | [supabase](../../.agents/skills/supabase/SKILL.md) |
| Postgres migrations, indexes and RLS | [supabase-postgres-best-practices](../../.agents/skills/supabase-postgres-best-practices/SKILL.md) |
| User task and navigation review | [ux-heuristics](../../.agents/skills/ux-heuristics/SKILL.md) |

The contrast scripts use Python. Browser checks need Playwright and a browser. Modern Web Guidance may download a CLI. Use existing project tooling when available. Keep screenshots and raw evidence outside Git.

## Import history

- [Binturong](https://github.com/PalSU-USG/Binturong/tree/b6cf0072e2a5c04d31a20bbee087549e1913e35d/.agents/skills) supplied the 14 root skills and [package lock](../../skills-lock.json). The commit and browser guides use Catalina examples. The Payload guide belongs to the CMS app and is outside this import.
- [Bintanong](https://github.com/bintanong420/Bintanong/tree/b03820f7ca2f08e0a1cb16864ead05aecdbb6cc6/.agents/skills) supplied the handoff workflow, artifact contract, Python inspector and tests. Catalina removes thesis dependencies, makes phases optional and checks the next phase number explicitly.
- Git tracks all snapshots. The lock covers the three package-managed skills only. When refreshing, compare source revisions, inspect scripts, preserve local changes and rerun [workflow checks](../engineering-workflow.md#review-and-proof).
