# ADR-007: Draw together (M1) and the new milestone order

- **Status:** Accepted (Nick, on PR #35, 2026-12-15)
- **Date:** 2026-12-13
- **Decider:** Nick (Tier-H: new ADR, a change to `docs/DESIGN.md`, new event types, and a change to what the visibility filter sends)

## Context

On 2026-12-13 Nick looked at M0 running and set a new order for the project. Shared drawing on a map comes first. The rules engine follows, then his own wargame, Sealed Orders. Everything runs locally in the browser until a later milestone hosts it on his droplet. In his words: "Are we going to do the shared thing? Like being able to upload a map and have multiple people draw on it? that first". He chose "Draw together first", and then "start building the draw together milestone".

M0 already syncs a map, tokens and dice between browsers through the event log. Drawing fits the same model: every stroke is an event, and the server stays authoritative. This ADR fixes the event types and rules for drawing before any code depends on them (ADR-000, items 1 and 3).

The planning documents behind this order are not in the repo yet. PR #24's documents (ADR-004 to ADR-006) still call the rules engine "M1", and they will be renumbered there.

## Decision

### Milestone order

| Milestone | Gate |
| --- | --- |
| M0: Shared table (closed) | Two players move tokens and roll dice on one table |
| **M1: Draw together** | Three browsers draw on one map with pens, arrows, shapes and text, erase and undo their own work, and after a server restart all three show the same drawing |
| M2: Rules engine | Little Wars plays end to end and replays from the log (PR #24) |
| M3: Sealed Orders | A cut-down Sealed Orders battle plays to a result, and each side sees only what it has spotted |
| M4: AI at the table | An AI seat plays a full Sealed Orders battle against a human through MCP and sees only what its side has spotted |
| M5: Planning table | The rest of the collaborative planning features: layers, private plans and a sealed reveal, timelines |
| M6: Hosted rooms | The group plays on Nick's droplet, and a stranger who finds it can do nothing |

Later, not numbered: the tabletop kit, homebrew and simulation, and 5e. Hosting for v1 stays a private group over Tailscale until M6 closes. No build goes on the internet before then.

### What a drawing is

A drawing is a shape on the table, measured in inches like everything else:

| Field | Meaning |
| --- | --- |
| `drawing_id` | `d_` plus 128 random bits in hex, chosen by the server (like token ids) |
| `kind` | `pen`, `line`, `arrow`, `rect`, `ellipse` or `text` |
| `points` | `[[x, y], …]` in inches. `pen` has 2 to 2,000 points. `line` and `arrow` have exactly 2, from tail to head. `rect` and `ellipse` have 2 opposite corners. `text` has 1, the top-left corner |
| `color` | `#rrggbb` |
| `width_in` | Stroke width, from 0.01 to 10 in |
| `fill` | Optional `#rrggbb` for `rect` and `ellipse` |
| `text` | For `text` only: 1 to 500 characters |
| `size_in` | For `text` only: the font height, from 0.1 to 50 in |

The seat that drew it is the event's `seat`, so the payload doesn't repeat it. Coordinates use the same limits as tokens (±100,000 in). The client simplifies freehand strokes and rounds points to 1/100 in before sending them, so a typical stroke is a few hundred points.

Drawings are always drawn above the map and grid and below tokens. Between themselves they are drawn in log order.

### Events

Three new event types, each at data version 1:

| Type | Data | Fold |
| --- | --- | --- |
| `drawing.added` | The drawing, as above, plus `cause` | Adds the drawing. Fails if the id exists |
| `drawing.removed` | `{ drawing_id, cause }` | Moves the drawing to the removed set. Fails if it isn't on the table |
| `drawing.restored` | `{ drawing_id, cause, drawing }` | Moves it back from the removed set, in its original draw order. Fails if it isn't there, or if `drawing` isn't the one removed. The event carries the whole drawing, so a client that never saw it, and a reader of the log alone, can draw it |

`cause` is one of `draw`, `erase`, `undo` or `redo`. The fold needs it to keep each seat's undo history (below), so the history is part of the state, rebuilt from the log like everything else, and survives a restart.

Removed drawings stay in the state while an undo history still points at them, and are dropped when none does. A removed drawing is never sent to clients.

### Undo and redo

Each seat has its own history of its last 100 drawing actions, kept by the fold:

- Drawing something or erasing something pushes an entry and clears that seat's redo list.
- **Undo** reverses the seat's most recent entry: an added drawing is removed, and an erased drawing is restored. The entry moves to the redo list.
- **Redo** does it again and moves the entry back.
- **Undo only touches your own actions.** If someone else erases or restores a drawing, every other seat's history entries that refer to it are dropped. Your undo can never bring back something another person deliberately erased, or erase something they restored.
- Undo never applies to tokens, dice or the map. Those keep their M0 behaviour.

Two new intents, `drawing.undo` and `drawing.redo`, carry no data. The server answers with the event that results, or rejects with `nothing_to_undo` or `nothing_to_redo`.

### Intents

| Intent | Data | Result |
| --- | --- | --- |
| `drawing.add` | The drawing without `drawing_id` | `drawing.added` with cause `draw` |
| `drawing.erase` | `{ drawing_id }` | `drawing.removed` with cause `erase` |
| `drawing.undo` | `{}` | `drawing.removed` or `drawing.restored` with cause `undo` |
| `drawing.redo` | `{}` | `drawing.restored` or `drawing.removed` with cause `redo` |

Any seat may draw, and any seat may erase any drawing, as with tokens in M0. A GM-only "clear the table" and per-seat drawing permissions wait for the planning table (M5).

`drawing.add` may carry up to 64 KiB of data. Every other intent keeps M0's 4,096-byte limit.

### What clients see

Drawings are public: every seat sees every drawing on the table. The visibility filter passes the three drawing events through, and `State` gains a `drawings` list in draw order. It does **not** include the removed set or any seat's undo history.

A client draws its own stroke straight away as a pending ghost, as M0 does for token moves (ADR-003). The ghost is replaced when the `drawing.added` event arrives, or removed if the intent is rejected. Other people's strokes appear when they finish. Live cursors and strokes in progress are not in M1.

### The empty table

A room with no map shows a plain 48 × 36 in table with a 1 in square grid, drawn by the client. Loading a map replaces it, as in M0. This needs no event.

## Alternatives considered

- **A CRDT or OT document for drawings.** Rejected. It would make the client the source of truth, breaking invariant 1. It would also put every drawing on every device, which the hidden plans of M5 can't allow.
- **Undo kept on the client, as compensating intents.** Simpler on the server, but undo would be lost on reload and two tabs of one seat would disagree. Keeping the history in the fold makes undo survive a restart and keeps it server-authoritative.
- **Client-chosen drawing ids.** They would allow true optimistic edits. Not needed while edits are added or removed whole. Revisit if M5 adds editing shapes in place.
- **Sending strokes point by point as they're drawn.** Rejected for M1. It would put thousands of events in the log for one stroke. Live strokes, if wanted, go through an unlogged channel later.
- **Moving or editing a drawing in place.** Not in M1: erase and redraw. It adds an update event and conflict rules that M1 doesn't need.

## Consequences

- `docs/DESIGN.md`'s milestone table changes to the order above. The GitHub milestones are renamed to match.
- `table.StateVersion` goes from 2 to 3, so old snapshots are rebuilt from the log.
- `protocol.Version` stays 1. Old clients ignore the new event types, and the new state field is additive.
- PR #24 renumbers the rules engine to M2 before it merges. Its ADR-006 milestone swap is superseded by this ADR.
- The log grows with drawing. A pen stroke of 300 points is about 5 KB. A busy session of 2,000 strokes adds about 10 MB, which SQLite handles easily.
