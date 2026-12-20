---
name: catalina-phase-handoff
description: Start, validate, pause or close a numbered Catalina implementation phase.
---

# Catalina Phase Handoff

Read [the artifact contract](references/artifact-contract.md) and [the index](../../../plans/INDEX.md). From the repository root with Python 3.10+ and Git, run:

```sh
python .agents/skills/catalina-phase-handoff/scripts/phase_state.py inspect --repo .
```

1. Compare the active plan, checkpoint and prior handoff with Git and fresh test results. Resolve differences before resuming. Start at phase 0. Keep future plans marked preparation_only until work starts.
2. Update checkpoint sequence, verified commit, dirty paths, decisions, current step and evidence after material changes. Keep the plan stable. Link the checkpoint in the index.
3. Review body sections and exit criteria manually. The validator checks phase structure and sequence only. A passing command cannot establish payment correctness or authorize a pilot.
4. At closure, mark the checkpoint superseded and plan complete. Write the final handoff with the verified implementation revision and consecutive next phase. Update the index. For blocked work record the recovery condition and stop advancement.

```sh
python .agents/skills/catalina-phase-handoff/scripts/phase_state.py validate --repo .
python .agents/skills/catalina-phase-handoff/scripts/phase_state.py can-advance --repo .
```

Require both commands to succeed before advancing. Without a phase, validation succeeds and advancement is refused.
