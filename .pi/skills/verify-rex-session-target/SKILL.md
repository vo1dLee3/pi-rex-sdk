---
name: verify-rex-session-target
description: Check that a Rex codemode tool call cannot land in a session other than the one holding the target block. Use when changing session or block references anywhere in pi/rex-tool-operations.ts, pi/rex-tool-schemas.ts or src/target-service.ts, and before shipping any change that lets a caller pass `block:<uuid>` where a session is expected.
---

# Session targeting

**Property.** Every block-scoped Rex codemode tool sends its call with the session that holds the target block, for every order in which that block can close around the call. A call that cannot resolve its block sends nothing.

**Harm.** The tools type commands into a terminal. A call that carries the wrong session types into a different pane, in a different session, possibly a different machine. That is how a `rm -rf` reaches the wrong shell.

The claim it holds the code to comes from the prompt Rex injects into every Pi session: "You can pass a full block ID anywhere a session goes". The CLI keeps that promise since `fe936f8`. The codemode tool layer is the part that has to keep it too.

## Run it

```bash
.pi/skills/verify-rex-session-target/run.sh              # exit 0 means the property holds
.pi/skills/verify-rex-session-target/run.sh --can-fail   # exit 0 means the bug this guards is still caught
```

Needs `java` 17 or newer. The first run downloads `tla2tools.jar` (v1.8.0) into `.cache/` and verifies its SHA-256. The whole check takes under a second and produces about 8 states. Run `--can-fail` after you edit the spec, never as part of a normal gate.

Read a failing run with the pstack `/statechart` skill. It turns the counterexample into the shortest sequence of steps in plain words: which step chose the session, and at which point the block closed.

Run this too. It is the half of the gate that runs on the real implementation, where the model only runs on the design. It covers the schema, the cast, and that a failed resolution suppresses the call:

```bash
vp test pi/test/rex-codemode.test.ts
```

## What it models

`SessionTarget.tla` models one block-scoped call in flight and every interleaving of three steps: resolve the reference (`target.resolve`, the call `targets_sessionForBlock` wraps), the block closing, and the call reaching the wire. `Fallback = TRUE` in `SessionTarget.broken.cfg` switches on the bug the invariant guards: falling back to the process's ambient session when the block resolves to nothing.

**In scope.** Which session id the tool layer puts on the wire for a `block:` reference, and whether a call with an unresolvable block is suppressed. Every interleaving of close and send, including close before resolve, close between resolve and send, and close after send.

**Out of scope.** Whether the server accepts that session. Whether the caller's explicit `session:<uuid>` belongs to the block: the server validates a mismatched pair, and this model does not. Anything after the call reaches the wire, such as ordering of two concurrent calls, marks, and `since` handling.

**Bounds.** Two blocks, one ambient session, one target block whose home session differs from the ambient one. The state graph is small enough that TLC explores it completely, which is why two blocks is a bound and not a sample: adding blocks cannot add a new order of the three steps.

## Code it covers

| Code                                                                                             | What the model takes from it                                                                             |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `pi/rex-tool-operations.ts:185` `const blockTarget = { sessionId: SessionId, blockId: BlockId }` | the shape every block-scoped tool shares, and the one place a `block:` reference has to be accepted      |
| `pi/rex-tool-operations.ts:398` `terminals_writeLine`, run at `:406`                             | a representative dispatch: the decoded target is handed straight to the SDK, which is the `Send` step    |
| `pi/rex-tool-operations.ts:1196` `targets_sessionForBlock`                                       | the `Resolve` step, `rex.targets.sessionForBlock(blockId)`                                               |
| `pi/rex-tool-operations.ts` `withResolvedSession`                                                | the `Resolve` step: turns `block:<uuid>` into the session that holds it, and fails when nothing holds it |
| `pi/rex-tool-operations.ts:120` `inputOperation` decode                                          | the first half of `Send`: validation runs on the already-resolved session                                |

Sync commit: `fe936f8`, the last commit before `withResolvedSession` existed. At that commit the model's `Resolve` step had no counterpart: `blockTarget` validated `sessionId` as `session:<uuid>` only, so a `block:` reference failed at decode. That gap was the finding this skill was built around. The working tree now adds `withResolvedSession` plus two tests in `pi/test/rex-codemode.test.ts`; move this line to the commit that lands them, after rerunning `run.sh` and those tests.

**Move the sync commit forward only after** you have read the diff of the files above and confirmed that (a) `blockTarget` still describes how a session is named, (b) every block-scoped tool still resolves through one shared step, and (c) the model's three steps still map to one Resolve, one optional Close and one Send. Otherwise update the spec first, then move the commit.

## Real bug or modeling error

- A violation whose trace shows `carried = "s1"` (the ambient session) while the target block lives in `s2` is a real bug: some path chooses the ambient session instead of resolving the block. The fix is in the code, never in the spec.
- A violation whose trace shows a step that no longer exists in `pi/rex-tool-operations.ts` means the model drifted. Update the spec to the new code, rerun `--can-fail`, and move the sync commit.
- If `--can-fail` passes (the invariant holds with `Fallback = TRUE`), the invariant was weakened. Restore it from git; a check that cannot fail proves nothing.

## When the code changes on purpose

1. Find the shared resolution step. If a new builder or tool spreads `blockTarget` without going through it, the tool is outside this verification: either route it through the step or say so in the coverage table above.
2. Rerun `run.sh --can-fail`, then `run.sh`, then `vp test pi/test/rex-codemode.test.ts`.
3. Add a row to the coverage table for anything new that decides which session goes on the wire, and move the sync commit.
