# ADR-005: Rules engine, v1: entities, actions, the floor, and the Starlark API

- **Status:** Proposed
- **Date:** 2026-11-02, revised 2026-12-13 after review, renumbered 2026-12-17 (the rules engine is now M2, ADR-007)
- **Decider:** Nick (Tier-H: new ADR; event log schema, Starlark API surface, new dependency, dice and seat-permission paths; ADR-000 items 1–4 and 6)

## Context

M2's scope is the entity model, ruleset packages, the Starlark sandbox, and the event log, with Little Wars as the first ruleset. ADR-004 defines what a package is. This ADR defines what happens at runtime: what an entity is, how a player's action becomes events, who may act when (the floor), what scripts may call, and what goes in the log.

The invariants shape everything here. The server is authoritative (1). State changes only through events (2). Randomness comes only from the session's dice source (3). Each seat sees only what it may see (4). Scripts compute outcomes and can't touch the filesystem, network, clock, or randomness (5).

Little Wars is the M2 ruleset, but it isn't the hardest case. M3's target is Sealed Orders, a WeGo wargame: both sides give secret orders at the same time, the orders are revealed, and resolution runs in phases that are simultaneous within each phase, with hidden units and spotting. M2 doesn't build any of that. It does avoid any format that M3 would have to break, so the floor, rolls, ids, visibility and batch headers below are shaped for it.

## Decision

### Entities

An entity is a piece on the table: one infantry-man, a gun, later a 5e monster or a Sealed Orders squad.

- **Engine fields:** `id`, `kind` (from the package schema), `side` (optional), `pose` (`x`, `y`, `rotation`, as in M0), and `base` (from the kind).
- **Components:** the typed fields the schema declares for the kind. The engine checks them on every change and doesn't interpret them.
- **Game components:** session-level fields such as the move number and scores, declared under `game` in the schema.
- **Ids are opaque strings.** The server derives them from a per-session creation counter held in fold state, the way `DiceRolls` counts rolls (ADR-002). They never come from `crypto/rand`: the same log prefix and the same action always produce the same ids. Scripts and clients must not parse an id or infer anything from its form, because M3 may change the derivation so ids don't reveal how many hidden units exist.
- **Order is the creation index.** `ctx.entities()` and every other list the engine hands a script are sorted by creation index, not by id.
- M0's tokens and map, and M1's drawings, stay as they are: free annotations outside the rules. Entities are the game pieces. Merging the models is left until a ruleset needs it. This departs from DESIGN.md's "every piece is an entity", and ADR-006 records it.
- Parent entities (units containing models) are left out of M2. An optional `parent` field can be added in M3 without breaking anything.

### Sides and seats

A session with a ruleset has the sides its schema lists. A seat joins a side with the `side.join` intent. M2 allows one seat per side; a seat with no side can watch. Which side a seat is on is game state, so it's an event. A seat can't leave a side in M1, so a lost seat token strands that side. That is acceptable for a private group and will be fixed with GM controls.

The free intents from M0 and M1 change meaning in a ruleset session. Once `setup` has run, `dice.roll` and `map.load` are refused with `illegal_action`. Otherwise any seat, watchers included, could consume the game's roll indexes. Token and drawing intents stay allowed, because tokens and drawings are annotations.

### The floor

The floor is the engine's one turn-structure primitive (DESIGN.md): who may act now. It is a **set of sides**, possibly empty, plus a phase name, both set by scripts. In Little Wars the set always holds one side. In Sealed Orders' orders phase it holds both. The phase name means something only to the ruleset, such as Little Wars's `guns` and `men`.

`authorize` (ADR-003) enforces it. An `action.take` from a seat whose side isn't in the floor's set is rejected with `not_your_turn`, before any script runs. Each action also declares which phases it's allowed in, and the engine checks that too. Scripts can refuse anything else.

### Actions

An action is something a ruleset lets a side do, like move men, fire a gun, resolve a melee, or end the move.

- `scripts/main.star` defines an `actions` dict. Each entry has an args schema (ADR-004's schema language, including `point`, `pose`, `object` and `list`), the phases it's allowed in, and a `run(ctx, args)` function.
- The client sends `action.take { action, args }`. The engine checks the floor and phase, validates `args` against the schema, and calls `run` on the session loop.
- `run` reads state and emits **effects** through `ctx`. Effects apply to a working copy as they're emitted, so later reads in the same action see them.
- When `run` returns, the engine validates every effect against the package schema, then turns the effects into events and appends them as **one transaction**, headed by one `action.resolved` event. The fold doesn't validate against the schema: it does structural checks only, as in M0, and stays free of the package.
- An action fails with `rule_error`, and nothing is logged, if the script errors, runs out of steps or time, returns a value that isn't valid JSON (NaN, infinity, or an integer outside ±2^53), or emits an invalid effect (a component of the wrong type, an unknown entity).
- A script refuses an action by calling `ctx.reject(message)`, which doesn't return. The player sees `rejected { code: "illegal_action", message }`.
- **Refusals can't leak rolls.** A roll is a pure function of the seed and the roll index, and the index only advances when a roll is logged. If a refused or failed action could show a roll, the player would see the next roll before it happens. So once a script has called `ctx.roll`, `ctx.reject` is a script error, and any `rule_error` after a roll returns a generic message to the player (details go to the server log). Rules check legality before they roll.
- After every action the engine calls the ruleset's optional `after_action(ctx)` hook, in the same transaction, for checks such as victory or end-of-move cleanup.
- `setup(ctx, options)` runs once when a session is created. It sets the initial floor, game components, and starting entities, such as preset armies. **Session creation is atomic:** `session.created`, `session.ruleset_selected`, a system `action.resolved` header and setup's events go in one append, so a crash can't leave a half-made session.
- **Size.** `action.take` may carry up to 64 KiB of args, enough for a 200-man group move. It uses the per-kind limit M1 added for `drawing.add`, which also allows 64 KiB; other intents stay at 4096 bytes, and the WebSocket frame limit (72 KiB) already fits both. The server sends an action's whole batch of events to each client as one frame, so one large action can't overflow a client's send queue.

### The Starlark sandbox

- **Library:** `go.starlark.net` at `v0.0.0-20261021141710-4f4267fb140d`. It's listed in ADR-001 and gets its `deps-allowlist.txt` line in the PR that adds it, under the sign-off this ADR asks for. It needs Go 1.25, which is what we use.
- **Dialect:** fixed in `syntax.FileOptions` and part of the API surface: `set` allowed, `while` allowed, recursion allowed, top-level control flow refused. Changing it bumps `engine_api`.
- **Modules:** scripts get the Starlark core language, `math`, and the `ctx` argument. They get no `time`, `random`, `json`, file, network, or environment access. `print` goes to the server log. `load()` works only for other `.star` files in the same package.
- **Frozen values:** module globals are frozen after load, and every value passed in is frozen, so scripts can't keep state between calls or change state behind the engine's back.
- **Limits:** each call runs on a fresh thread with a step limit and a wall-clock limit, both engine configuration rather than API constants (10 million steps and 2 seconds to start with). A Sealed Orders turn resolves in one call, so these will be tuned. Running out is a `rule_error`. The step limit doesn't bound memory or time inside one builtin call (`[0] * (1 << 29)` is one step), so the sandbox is a guard against buggy packages, not a security boundary against hostile ones. Packages are built in or added by the host.
- **Determinism:** every dict the engine builds for a script (components, `ctx.game`, `ctx.data`, args) is built in sorted key order, and lists come sorted by creation index. Starlark has no hidden randomness. The same state, arguments, and dice therefore give the same effects on the same build. Go may fuse float operations differently on another architecture, so poses are quantised to 1/1000 in before they're logged, measuring uses a fixed epsilon of 1/1000 in, and package tests avoid knife-edge distances. Replay doesn't depend on any of this, because it reads outcomes from the log, but package tests and simulation (homebrew and simulation, not yet scheduled) do.

### Script API v1 (`engine_api: 1`)

#### Values

| Value | Shape |
| --- | --- |
| point | `{x, y}` in inches |
| pose | `{x, y, rotation}`, rotation in degrees |
| entity | `{id, kind, side, pose, base, components}`, read-only |
| roll result | `{total, dice}`: `dice` lists each die's face in order, so pool games can count successes |
| floor | `{sides, phase}`; `sides` is a sorted list |

Calls with a bad argument (an unknown entity id, a wrong type) are script errors, which become `rule_error`.

#### Reading

| Call | Returns |
| --- | --- |
| `ctx.entities(kind=None, side=None)` | entities, sorted by creation index |
| `ctx.entity(id)` | one entity, or `None` |
| `ctx.game` | the game components |
| `ctx.floor` | the floor |
| `ctx.actor` | the side taking this action, or `None` in `setup` and system hooks |
| `ctx.data(name)` | the parsed `data/<name>.json` |

#### Measuring

Computed by the engine from bases, so every ruleset measures the same way.

| Call | Returns |
| --- | --- |
| `ctx.distance(a, b, method="edge")` | inches between two entities or points; `method` is `"edge"` (closest points of the bases) or `"centre"` |
| `ctx.within(where, radius, kind=None, side=None)` | entities whose base is within `radius` of an entity or point, nearest first, ties by creation index |
| `ctx.sweep(start, end, width)` | entities whose base a `width`-wide path from `start` to `end` touches, in order along the path |

#### Randomness

| Call | Effect |
| --- | --- |
| `ctx.roll(expr, label)` | rolls through the session's dice source (ADR-002) and returns a roll result. It's logged as a normal `dice.rolled` event, in order with the action's other events. |

#### Effects

| Call | Becomes |
| --- | --- |
| `ctx.create(kind, pose, side=None, **components)` | `entity.created`; returns the new id |
| `ctx.move(id, pose)` | `entity.moved` |
| `ctx.update(id, side=UNCHANGED, **components)` | `entity.updated`; `side` changes ownership, such as a captured gun |
| `ctx.remove(id, reason)` | `entity.removed` |
| `ctx.set_game(**components)` | `game.updated` |
| `ctx.set_floor(sides, phase)` | `floor.set` |
| `ctx.end_game(winner, scores, summary)` | `game.ended`; no actions are accepted after it |
| `ctx.note(text)` | `rule.noted`, a line in the game log explaining a ruling, such as "Melee: 9 Red against 11 Blue; 2 Red taken prisoner" |
| `ctx.reject(message)` | refuses the action and doesn't return (see Actions) |

Adding a call doesn't change `engine_api`, so the number can't say which added calls a package needs. In M2 that doesn't matter, because every package is built into the server it runs on. When packages can be loaded from elsewhere, that ADR adds a minimum server version to the manifest. Changing or removing a call bumps `engine_api` and needs sign-off (ADR-000 item 4).

### New event types (all `data_v: 1`)

These extend ADR-002's list.

| Type | `data` fields |
| --- | --- |
| `session.ruleset_selected` | `name`, `version`, `hash`, `options` (the setup options, visible to every seat); seq 2 in a ruleset session |
| `seat.side_joined` | `seat_id`, `side` |
| `action.resolved` | `action`, `side` (or `null` for setup and system resolution), `args`; heads each batch |
| `entity.created` | `entity_id`, `kind`, `side`, `pose: {x, y, rotation}`, `base` (resolved), `components` (with every default filled in) |
| `entity.moved` | `entity_id`, `from`, `to` (poses) |
| `entity.updated` | `entity_id`, `side` (only when it changes), `set` (changed components, full values), `unset` (names) |
| `entity.removed` | `entity_id`, `reason` |
| `game.updated` | `set`, `unset` |
| `floor.set` | `sides` (a list), `phase` |
| `rule.noted` | `text` |
| `game.ended` | `winner` (side, or `null` for a draw), `scores` (side → number), `summary` |

**The log is self-contained.** Each `entity.created` carries the resolved base and full components, so folding the log needs neither the scripts nor the schema.

`rule.noted` and `action.resolved` stay out of `State`. The game log the client shows is read from the events endpoint, so it survives a restart without growing the snapshot.

The `rs.` prefix stays reserved. M2 rulesets can't define their own event types: a fold that knows every type is simpler and safer. This amends ADR-002, which left the `rs.*` shapes to this ADR: they are deferred until a ruleset needs something the generic events can't say. The seed reveal also stays deferred, now that `game.ended` exists to trigger it.

### Protocol additions (ADR-003)

- `protocol.Version` goes from 1 to 2.
- New intents: `side.join { side }` and `action.take { action, args }`. New rejection codes: `not_your_turn`, `illegal_action`, `rule_error`, `game_over`.
- `POST /api/sessions` takes an optional `ruleset` and `options`. `GET /api/rulesets` lists the built-in packages.
- `welcome` gains a `ruleset` field, the **catalogue**: the package's name and version, its sides, kinds and bases, game components, display metadata (ADR-004), and its actions with their args schemas and phases. The client builds the table, its action forms and its drag gestures from this catalogue, with no ruleset-specific client code. The catalogue isn't filtered: rules aren't secret.
- No "legal actions" query in M2. The client offers an action's form during the action's allowed phases, and the server explains any refusal. A query for legal actions arrives with MCP in M4, which needs it for AI agents.
- **A seat's stream is a view of the log, not a subset of it.** `Filter.Event(seat, e, state)` may pass, drop, or rewrite an event. In M2 nothing is hidden, so it passes every event unchanged. That is a property of Little Wars, not a promise: under fog (M3) the filter drops hidden units' events and adds reveals built from post-event state.
- **A seat with no side gets the public view:** what every side may see, never more. In M2 that is everything except the dice seed. Under hidden units a watcher must not see more than a player, or any player could open a second browser to spy.
- **Log positions.** Every event on the wire carries its log seq (in `welcome`, `event` and `ack` frames). Once the filter drops events (M3), gaps in a seat's seqs would show that something hidden happened. M2 hides nothing, so the WebSocket doesn't change yet. The events endpoint (Replay, below) takes an opaque cursor rather than a seq from the start, so its API doesn't change when M3 takes seqs off the wire.
- **Retrying an action.** Intent ids are unique per connection, and the client doesn't resend an intent after a dropped connection: the person sees the outcome when the table reloads. That's enough for humans. M4's AI seats will retry on their own, so M4 makes intent ids unique per seat and answers a repeated id with its first outcome instead of running the action twice.

### Replay

- `GET /api/sessions/{id}/events?after={cursor}` returns the log in pages, where the cursor is an opaque string from the previous page (none for the first), filtered for the seat whose token the request carries, or as the public view if it carries none. The server folds as it filters, so the filter sees real state for each event. The response includes the catalogue, so a replay can draw bases without the package.
- After `game.ended`, every seat may fetch the unfiltered log.
- The client folds from an empty state with the same reducer it uses live. That needs a from-zero start path, because the live reducer starts from `welcome` and `session.created` is excluded from `EventData` today. Replay plays forward from the start; jumping to any point is left out of M2.

## Alternatives considered

- **Scripts mutate state directly.** Simpler to write, but nothing could be validated or logged as outcomes, and a buggy script could corrupt state. Effects keep the engine as the only writer.
- **Rulesets define their own event types (`rs.*`).** More expressive. It also means the fold runs ruleset code or treats data as opaque, so replay depends on the package. Deferred until a ruleset needs something the generic events can't say.
- **Re-running scripts on replay.** Rejected in ADR-002: replay would depend on script versions and re-roll dice.
- **Logging rolls from refused actions,** instead of forbidding refusal after a roll. That keeps every drawn roll in the log, but fills it with rolls nothing used and makes a refusal change state. Checking legality before rolling is simpler.
- **A floor holding one side, widened later.** Enough for Little Wars, but widening it for Sealed Orders would change `floor.set` and `ctx.floor` and break every package written in between.
- **Lua (gopher-lua) or JavaScript (goja).** Considered and rejected in ADR-001: making them deterministic and sandboxed takes work that Starlark gives by default.
- **A server-side legal-actions query in M2.** Better UI, but every ruleset would have to implement action enumeration before it's needed. M4's AI agents need it, so it arrives then.
- **A small client module per ruleset** for display, instead of display metadata in the package. More flexible, but every ruleset would need TypeScript, and the client would no longer be agnostic to rulesets.
- **Several seats per side, or seats switching sides.** Not needed for a two-player game. A later ADR can add it.

## Consequences

- The engine knows nothing about Little Wars, and Little Wars knows nothing about storage, networking, or dice internals. Another ruleset (Sealed Orders in M3, and 5e later) is another package against the same API.
- Every rule outcome, including each die a rule rolled and each ruling note, is in the log. In M2 every player sees all of it. From M3 the filter decides who sees what.
- The log replays without the package.
- A script bug can refuse an action but can't corrupt state or the log, and can't reveal a future roll.
- The client gets a generic action UI, driven by the catalogue, which is plain but works for any ruleset.
- Simultaneous orders, hidden units, and arcs and line of sight are left for M3, as additions: entity visibility, private action args, hidden rolls and notes (ADR-006 amends DESIGN.md, which says every roll is visible), and new measuring calls. None of them changes a format M2 defines.
- Rulesets are limited to generic events in M2. If one needs more, that's a new ADR.
