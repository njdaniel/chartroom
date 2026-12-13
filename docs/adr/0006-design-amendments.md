# ADR-006: DESIGN.md amendments: Sealed Orders as M2, and M1's departures

- **Status:** Proposed
- **Date:** 2026-12-13
- **Decider:** Nick (Tier-H: change to DESIGN.md, ADR-000 item 1)

## Context

DESIGN.md was written on Nov 1, before the M1 planning and before Sealed Orders existed. Six things in it are now out of date or at odds with decisions made since:

1. M3 is "our measured-movement core" with an open question about the first period module. Nick has since written that core: Sealed Orders, a WeGo wargame with a WW2 module first. It's the game Chartroom is being built for, and Nick wants it before 5e.
2. The content section names LANDWAR as the design reference for the wargame core. Nick didn't choose it, and Sealed Orders doesn't use it.
3. The content table says the wargame core lives in this repo. Sealed Orders now has its own repo.
4. "Every piece on the table is a generic entity", but ADR-005 keeps M0's tokens and map as free annotations outside the rules for M1.
5. "Every roll is logged ... visible to all players." Sealed Orders' hidden units will need rolls that only one side sees, such as a spotting check against a hidden unit.
6. DESIGN.md says the floor covers simultaneous orders but doesn't say how. ADR-005 makes it a set of sides.

## Decision

Amend DESIGN.md as follows.

- **Milestones:** swap M2 and M3.
  - **M2: Sealed Orders.** The WeGo wargame core (orders, command, fire, shock, close combat, morale) and its WW2 module, with hidden units, spotting and simultaneous orders. Gate: "A full Sealed Orders battle plays to a result, with each side seeing only what it has spotted."
  - **M3: 5e combat.** Scope and gate unchanged.
  - The note under the table becomes: Little Wars comes first because it's small enough to prove the engine, the event log and measured movement. Sealed Orders comes next because it's the game Chartroom is for, and it proves hidden information and simultaneous play before the much larger SRD goes in.
- **Open questions:**
  - Close "First wargame module" with "WW2 (Sealed Orders' first module), measured, not hex-and-counter".
  - "Which SRD first" is now needed by M3, not M2.
- **Content and licensing:**
  - Drop LANDWAR from the text and the table.
  - Replace the "Wargame core and period modules" row with: Sealed Orders, written by Nick, CC-BY-4.0, kept in its own repo ([njdaniel/sealed-orders](https://github.com/njdaniel/sealed-orders)); its Chartroom package may live in either repo.
  - Make the matching edits in CLAUDE.md (Licensing) and `rulesets/README.md`, which repeat the LANDWAR rule.
- **Entity model:** add "M0's tokens stay as free annotations outside the rules until a ruleset needs them merged (ADR-005)."
- **Rules engine:**
  - Change "visible to all players" to "visible to every player who may see it. A roll made against hidden information is logged in full and shown to the other side when the information is revealed, and to everyone after the game."
  - Note that the floor is a set of sides (ADR-005), which is how simultaneous orders work.

## Alternatives considered

- **Sealed Orders in M1, replacing Little Wars.** It proves more, but M1 would grow three to four times and take on hidden orders, the riskiest work in the design, alongside the sandbox, event log and replay.
- **Keep Sealed Orders in M3, after 5e.** It follows the original plan, but it delays the game Nick actually wants by a whole milestone, and 5e's SRD is the largest content job in the roadmap.
- **Keep Sealed Orders in this repo.** One place for everything, but the game is meant to be played on a physical table too, has its own license, and will change on its own schedule.
- **Leave "visible to all players" until M2.** Nothing in M1 hides a roll, but M1's formats are being shaped for M2 now, so the design doc should say where it's going.

## Consequences

- DESIGN.md matches the M1 ADRs and names a concrete M2 target.
- Hidden information, the hardest of the invariants to get right (4), is proved by M2 rather than M3.
- 5e waits one milestone longer.
- Invariant 3 is unchanged: every roll is still logged. Only who sees it, and when, depends on visibility.
- The LANDWAR CC-BY-SA rule disappears from the repo's instructions, since nothing here derives from it.
