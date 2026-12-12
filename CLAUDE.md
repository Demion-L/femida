# FEMIDA — Claude Code Instructions

This repository runs MONOLITH, a portable project knowledge and governance toolkit for AI-assisted development.
Before acting on any skill-triggering request, read the corresponding skill file.

---

## Session Start (every session)

Before starting any task, read in order:

1. `AGENTS.md` — project overview, architecture principles, current scope
2. `.monolith/memory/working/active.md` — what story is active (or confirm none)
3. `.monolith/context/maps/routing-map.md` — classify the task type
4. `.monolith/learning/injection-map.md` — load lesson categories relevant to the task type
5. `.monolith/protocols/cognition/cognitive-modes.md` — declare the behavioral mode for this task

**Declare the cognitive mode before starting work.** State it explicitly: "Mode: implementation" or "Mode: exploration". This constrains what mutations are allowed.

---

<!-- monolith:begin bootstrap sha256=fb39bfbeaaff3832 -->
## MONOLITH agent entry point

This project uses MONOLITH. At the start of every session, and before acting on
any request that may match a skill (status, finalize story, saving or listing
ideas, ...), read `.monolith/AGENT.md` and follow it. It lists the
available skills and routing; skills added later appear there, so this section
does not change when they do.
<!-- monolith:end bootstrap -->

---

## Skill Activation

When the user's request matches a trigger phrase, **read the skill file before taking any action**.

| Trigger phrases | Skill |
|---|---|
| "finalize story", "finalize X.Y", "complete story", "mark story done" | `.monolith/skills/finalize-story/SKILL.md` |
| "status", "what are we working on", "current status" | `.monolith/skills/current-status/SKILL.md` |
| "global overview", "project status", "global status" | `.monolith/skills/global-status/SKILL.md` |
| "analyze mistake", "learn from error", "self-improvement" | `.monolith/skills/self-improvement/SKILL.md` |

Full skill index: `.monolith/skills/INDEX.md`
Routing map: `.monolith/context/maps/routing-map.md`

---

## Autonomous Development: Mission Enrollment

No autonomous implementation without a traceable Mission (reading and discussion need none). `monolith mission current` shows
this worktree's Mission; `monolith mission enroll` registers or reuses it. With Managed Execution enabled the hook enrols the first
write and blocks a controlled write that cannot be enrolled. Never checkpoint or finish another context's Mission; take over only
via `monolith mission handoff <id> --reason "..."`. Details: `.monolith/AGENT.md`.

---

## Autonomous Development: Reporting Discipline

When you finish a stretch of autonomous work, your final report is a claim, not evidence. Before writing it:

1. Run `monolith governance check`.
2. Run `monolith handover check` (add `--json` for the structured form).
3. Compare each statement in your report with the result: missions, checkpoints, story state, verification evidence.
4. State every discrepancy (a completed mission is not a finalized story; a result you only reported is not verified).
5. Never present as confirmed what the handover lists as REPORTED, STALE, UNKNOWN or unverified.

Record verification so it can be checked: `monolith evidence run [--story <ID>] -- <command>` runs the command itself and
records its exit status (OBSERVED); `monolith evidence report ...` records only a statement (REPORTED, not verification).
Record progress with `monolith mission checkpoint` at significant milestones, before context compaction, before handing
work to another agent, on a significant blocker, and before finishing a long mission — not after every file, and never
with invented content. Finalization stays an owner-approved step (`monolith finalize`).

---

## Key Protocols

- Memory governance: `.monolith/protocols/governance/memory-governance.md`
- Command policy: `.monolith/protocols/governance/command-policy.md`
- Core invariants: `.monolith/protocols/governance/core-invariants.md`
- Skills governance: `.monolith/protocols/governance/skills.md`

---

## Project Structure (quick reference)

| Layer | Path | Purpose |
|---|---|---|
| Working memory | `.monolith/memory/working/` | Active story, story index |
| Long-term memory | `.monolith/memory/long-term/` | Decisions, execution history |
| Skills | `.monolith/skills/` | Workflow procedures |
