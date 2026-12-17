# M2 issue list (proposed)

**Milestone:** M2: Rules engine
**Gate:** Little Wars plays end to end and replays from the log.
**Revised:** 2026-12-13, after review. Dependencies are corrected, the action pipeline and Little Wars melee are split, and the gaps the review found have issues. Renumbered 2026-12-17: ADR-007 made the rules engine M2, after M1 (Draw together), so each issue says what it now builds on.

These become GitHub issues with the `ready` label and the M2 milestone once Nick approves this list, ADR-004, ADR-005, ADR-006, and the [Little Wars adaptation](little-wars-adaptation.md). Each one is a single branch and PR. 🔒 marks an issue whose PR needs Nick's review before merge: it adds a dependency (ADR-000 item 2), touches dice, seat permissions, or visibility (item 6), or adds rules content (item 7).

```mermaid
flowchart LR
  1[1 Starlark sandbox 🔒] --> 3[3 Package loader]
  2[2 Spatial measuring] --> 5
  3 --> 5[5 Effects and commit]
  4[4 Entities in the fold 🔒] --> 5
  5 --> 6[6 ctx.roll 🔒]
  5 --> 7[7 Floor and sides 🔒]
  3 --> 8
  7 --> 8[8 Sessions with a ruleset 🔒]
  6 --> 9[9 Package test runner 🔒]
  8 --> 9
  9 --> 10[10 LW: moving and firing 🔒]
  10 --> 11[11 LW: melee and prisoners 🔒]
  11 --> 12[12 LW: capture and victory 🔒]
  8 --> 13[13 Events endpoint 🔒]
  4 --> 14[14 Client: entities and moves]
  8 --> 14
  14 --> 15[15 Client: actions and game log]
  12 --> 15
  13 --> 15
  13 --> 16[16 Replay view]
  14 --> 16
  12 --> 17[17 Headless play check]
  15 --> 18[18 M2 gate end-to-end test]
  16 --> 18
```

Issues 1, 2 and 4 can start together once the ADRs are accepted. Issue 19 (docs) runs alongside.

---

## 1. Starlark sandbox 🔒

`internal/rules/sandbox` runs package scripts with `go.starlark.net` under ADR-005's dialect and limits. It adds the module at the exact version ADR-005 names to `go.mod`, `deps-allowlist.txt`, and ADR-001's dependency list.

**Acceptance criteria**
- `load()` works for `.star` files in the same package and fails for anything else, including `..` paths.
- There is no way for a script to read the time, draw randomness, or touch files, the network, or the environment. A test tries each one and checks it's absent. There is no `json` module, and `print` goes to the server log.
- The dialect matches ADR-005's `syntax.FileOptions`, with a test per option.
- A script that loops forever stops at the step limit, and one stuck in a builtin stops at the wall-clock limit, each with a `rule_error` that names the file and line.
- Values handed to scripts are frozen, and module globals are frozen after load, so a `run` that mutates a global fails.
- Dicts built from Go maps iterate in sorted key order. The same script with the same input produces byte-identical output 100 times in a row.
- A returned NaN, infinity, or integer outside ±2^53 is a `rule_error`, not a server error.

**Depends on:** ADR-005 accepted. 🔒 new dependency.

## 2. Spatial measuring

`internal/spatial`: circle and rectangle bases with poses, edge-to-edge and centre-to-centre distance, "within radius" queries, and the swept path ADR-005 calls `sweep`. Pure Go, no dependencies.

**Acceptance criteria**
- Table-driven tests for circle–circle, circle–rect, and rect–rect at several rotations, with known answers (touching is 0, overlapping is 0).
- `sweep` returns the bases a path touches in order along the path, and none it misses by more than the epsilon.
- `within` returns entities nearest first, with ties broken by creation index.
- Comparisons use ADR-005's 1/1000 in epsilon, and poses are quantised to 1/1000 in.

**Depends on:** ADR-005 accepted.

## 3. Ruleset package loader

`internal/rules/pkg` reads and validates a package (ADR-004): the manifest, the schema language (including `point`, `pose`, `object` and neutral kinds), display metadata, data, and that the scripts load. It computes the content hash and adds `chartroomd ruleset check <dir>` and `make rulesets`. Built-in embedding (`rulesets/embed.go`) arrives with the first package in #10; until then the loader is tested on packages under `testdata/`.

**Acceptance criteria**
- Each kind of invalid package (bad manifest, unknown `format` or `engine_api`, missing license, a bad schema type, bad display metadata, data that isn't JSON, a script that doesn't load) is rejected with an error that names the file and the problem.
- The hash is the same on every machine and changes when any file changes (test). `rulesets/.gitattributes` fixes line endings.
- `make rulesets` runs in CI.

**Depends on:** 1, ADR-004 accepted.

## 4. Entities in the fold 🔒

`internal/table` gains entities, game components, sides, the floor (a set of sides), and ADR-005's event types. Entity ids come from a creation counter in fold state. The fold checks structure only, not the package schema. `StateVersion` (3 since M1's drawings) and `protocol.Version` (still 1) bump. The protocol's `EventData`, the welcome `State`, and the visibility filter's `State` cover the new state, the TypeScript is regenerated, and `web/src/state.ts` handles the new event types so its exhaustiveness check still passes.

**Acceptance criteria**
- Every new event type folds as ADR-005 describes, including `unset`, removal, and a change of side (tests).
- `entity.created` carries the resolved base and full components, and folding needs no package.
- Ids are deterministic: the same log prefix and the same events give the same ids (test).
- `rule.noted` and `action.resolved` don't grow `State`.
- Snapshot-plus-tail equals fold-from-zero for generated sequences of the new events. The fold still imports only what `TestFoldImportsArePure` allows.
- The filter passes the new events unchanged and still removes the dice seed. The existing hide-everything test still covers every outgoing path.

**Depends on:** ADR-005 accepted. 🔒 visibility filter.

## 5. Action pipeline: effects and commit

The session loop runs `action.take` up to the script and back: args validated against the schema, the script run with ADR-005's reading, measuring and effect calls, effects applied to a working copy, every effect validated against the package schema, then one atomic batch of events headed by `action.resolved`, then `after_action` in the same transaction. Gives `action.take` a 64 KiB size limit through the per-kind limit M1 added for `drawing.add`, and sends each batch to each client as one frame.

**Acceptance criteria**
- A script error, a step or time limit hit, or an invalid effect rejects the intent with `rule_error`, and nothing is logged (test).
- `ctx.reject` refuses with `illegal_action` and its message, and doesn't return.
- Effects apply to a working copy, so reads later in the same action see them.
- A 100-entity move commits as one batch and every connected client stays connected (test against a real server).
- `ctx.end_game` stops all further actions with `game_over`.

**Depends on:** 2, 3, 4.

## 6. `ctx.roll` 🔒

Scripts roll through the session's dice source. Each roll is logged as `dice.rolled` in order within the batch and returns `{total, dice}`.

**Acceptance criteria**
- `ctx.roll` uses consecutive roll indexes. A restart mid-game continues the same dice sequence (test, like the existing dice restart test).
- After a roll, `ctx.reject` is a script error, and any `rule_error` returns a generic message, so no refused or failed action can reveal a roll (test that a refusal after a roll shows nothing of it).
- A failed action leaves the roll index where it was.

**Depends on:** 5. 🔒 dice.

## 7. Floor and sides 🔒

`authorize` checks that the acting seat's side is in the floor's set and that the action is allowed in the current phase, before any script runs. Adds `side.join` (one seat per side). Once a ruleset session has run `setup`, the `dice.roll` and `map.load` intents are refused. Token and drawing intents stay allowed.

**Acceptance criteria**
- An action from a side not in the floor, or in a phase it isn't allowed in, is rejected with `not_your_turn` or `illegal_action` before any script runs.
- A floor holding both sides lets both act (test with a two-side floor, even though Little Wars never sets one).
- A second seat can't join a side that's taken. A seat with no side can watch but not act.
- `dice.roll` and `map.load` are refused in a ruleset session after setup and still work in sessions without a ruleset. Tokens and drawings work in both (test).

**Depends on:** 5. 🔒 seat permissions.

## 8. Sessions with a ruleset 🔒

`POST /api/sessions` takes `ruleset` and `options`. `GET /api/rulesets` lists packages. Creating a session stores the package by hash in `ruleset_packages` and appends `session.created`, `session.ruleset_selected`, a system `action.resolved` header and `setup`'s events in one transaction. Loading a session uses its pinned copy and re-checks the hash. The welcome gains the `ruleset` catalogue, including display metadata.

**Acceptance criteria**
- Session creation is atomic: a crash injected during setup leaves no session (test).
- A session runs its pinned copy, not the built-in one, and a stored copy whose hash doesn't match is refused (test).
- The welcome's catalogue lists sides, kinds and bases, game components, display metadata, and actions with their args schemas, phases and gestures, and the TypeScript types are regenerated.
- Sessions without a ruleset still work exactly as they do now, drawing included (the M0 and M1 gates pass).

**Depends on:** 3, 7. 🔒 seat permissions.

## 9. Package test runner 🔒

Runs `tests/*.json` scenarios (ADR-004) through the real engine: setup, seed, actions with sides, and expected events, state, or rejections. The seed is set in-process only.

**Acceptance criteria**
- A failing expectation reports the scenario, the step, and the expected and actual values.
- Tests can expect a rejection with a code and part of its message.
- A test package in the runner's own tests passes, and a broken copy of it fails.
- No HTTP or WebSocket path can set a session's seed (test).

**Depends on:** 6, 8. 🔒 dice (seed injection).

## 10. Little Wars: moving and firing 🔒

`rulesets/little_wars` and `rulesets/embed.go`: manifest, schema with display metadata, the one-gun and two-gun presets, building layouts, setup on the 72 × 48 in table with back lines on the short edges, deployment, alternating moves with the `guns` and `men` phases, movement limits and spacing, gun crew, moving guns, and firing with the shot model, all as signed off in the adaptation document.

**Acceptance criteria**
- Every rule in the adaptation's movement and firing rows has a package test.
- With a fixed seed, a shot's landing point and casualties are what the test expects, including a friendly casualty and a shot stopped by a building.
- The README states the source and license.

**Depends on:** 9. 🔒 rules content.

## 11. Little Wars: melee and prisoners 🔒

Melee at the end of a move, isolation and support, the moving side's `melee` choice phase with its one-click default, and prisoners leaving the table.

**Acceptance criteria**
- Wells's examples pass as tests: 9 against 11 isolated, 3 against 8 isolated, and 19 against 13 with five in support. So do equal numbers and supported inferior forces.
- The default casualty choice and a changed choice both resolve correctly.
- Prisoners leave the table and are counted for scoring.

**Depends on:** 10. 🔒 rules content.

## 12. Little Wars: capture and victory 🔒

Gun capture (the gun changes side), men crossing their own back line, Fight to a Finish, live scoring, "in a position to take", and the draw rule.

**Acceptance criteria**
- Gun capture, scoring, and the draw rule each have a test.
- A full one-gun game plays from setup to `game.ended` in a scenario test.

**Depends on:** 11. 🔒 rules content.

## 13. Events endpoint 🔒

`GET /api/sessions/{id}/events?after={cursor}` returns the log in pages, with an opaque cursor (ADR-005, Log positions), folding as it filters: for the seat whose token the request carries, or the public view without one. The response includes the ruleset catalogue. After `game.ended`, any seat gets the unfiltered log.

**Acceptance criteria**
- The endpoint never returns the dice seed before the game ends (test, like the existing WebSocket seed test).
- The filter sees real state for each event (test with a filter that depends on state).
- Paging returns every event once, in order.
- The cursor is opaque to clients: nothing in the client or the tests parses it.

**Depends on:** 8. 🔒 visibility filter.

## 14. Client: entities and group moves

The table draws entities from their bases, sides and display metadata, between the drawings and the tokens. With the Move tool you can select one or many (click, shift-click, drag a box) and move them together with ghosts and a distance readout per man, through the `move` gesture. The other drawing tools keep working on a ruleset table. A floor and phase indicator, a side picker on joining, and a ruleset picker in the lobby.

**Acceptance criteria**
- The client reducer folds every new event type (Vitest).
- Dragging a group sends one `action.take` with each man's new pose. Nothing moves until the events arrive, as in M0.
- A 100-man drag works without the client or the server dropping the connection.
- A seat watching, or not holding the floor, can select but not move.

**Depends on:** 4, 8.

## 15. Client: actions and the game log

Action buttons and forms built from the catalogue: the `target` gesture (aiming a gun at a point), entity arguments from the selection, and the melee choice with its default. The game log, read from the events endpoint, shows `rule.noted` lines, rolls, and action headings together, and survives a reload. Live scores and a game-over banner.

**Acceptance criteria**
- Every Little Wars action can be taken from the UI, without any Little Wars-specific client code (the catalogue drives it).
- A rejection shows its message to the person who acted.
- The game log reads in log order, is the same for both players, and is still there after a server restart.

**Depends on:** 12, 13, 14.

## 16. Replay view

`/s/<id>/replay` fetches the events endpoint and folds from an empty state with the client's reducer, stepping forward and back one action at a time, with each action's heading shown. Adds the reducer's from-zero start path.

**Acceptance criteria**
- Stepping to the last seq shows exactly the live table (Vitest on the reducer, and in #18 end to end).
- Replay needs no package: it draws from the log and the catalogue alone.

**Depends on:** 13, 14.

## 17. Headless play check

A Go test plays about 10 seeded Little Wars games with a simple random policy (pick a legal-looking action, accept refusals) until `game.ended` or a move limit. It finds script errors and checks the fold.

**Acceptance criteria**
- Every game finishes with no `rule_error`.
- For each game, folding its log from zero gives exactly the live state, and so does snapshot-plus-tail.
- It runs in CI in under a minute.

**Depends on:** 12.

## 18. M2 gate: end-to-end test

A Playwright test with two browsers against a real `chartroomd`, alongside the M0 and M1 gates and using `e2e/support.ts`. No seed flag is added to the binary, so the test doesn't depend on where shots land.

**Acceptance criteria**
- Both players create and join a Little Wars game from the lobby and take a side each.
- They play it to a result through the UI: deployment, moves, gun fire (each shot logs its rolls), and a melee that decides the game, with a casualty choice.
- The server is killed and restarted mid-game; both reconnect and the game continues.
- After `game.ended`, the replay view stepped to the end matches the final table, and stepped to the start matches the deployment.
- Runs in CI.

**Depends on:** 15, 16.

## 19. Docs

Keep the docs in step with M2 as it lands: CLAUDE.md's Commands section (`make rulesets`, `chartroomd ruleset check`, and the M2 gate in `make e2e`), ADR-001's layout (`internal/rules`, `rulesets/embed.go`) and dependency list, and the amendments ADR-005 records for ADR-002 and ADR-003.

**Acceptance criteria**
- Every command in CLAUDE.md works as written.
- ADR-001, ADR-002 and ADR-003 each point to ADR-005 where it amends them.

**Depends on:** nothing; update as each issue merges. 🔒 for the ADR amendments (ADR-000 item 1).
