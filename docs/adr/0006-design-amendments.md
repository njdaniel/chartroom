# ADR-006: DESIGN.md amendments for the rules engine

- **Status:** Proposed
- **Date:** 2026-12-13, narrowed 2026-12-17 after ADR-007
- **Decider:** Nick (Tier-H: change to DESIGN.md, ADR-000 item 1)

## Context

DESIGN.md was written on Nov 1, before the rules engine was planned and before Sealed Orders existed. ADR-007 has since set the milestone order (the rules engine is M2, Sealed Orders M3) and closed the "first wargame module" question. This ADR first proposed those changes too; they're now done, so it covers only what's left. Five things in DESIGN.md are out of date or at odds with ADR-004 and ADR-005:

1. The content section names LANDWAR as the design reference for the wargame core. Nick didn't choose it, and Sealed Orders doesn't use it. CLAUDE.md and `rulesets/README.md` repeat its CC-BY-SA rule.
2. The content table says the wargame core lives in this repo. Sealed Orders has its own repo.
3. "Every piece on the table is a generic entity", but ADR-005 keeps M0's tokens and map, and M1's drawings, as free annotations outside the rules.
4. "Every roll is logged ... visible to all players." Sealed Orders' hidden units will need rolls that only one side sees, such as a spotting check against a hidden unit.
5. DESIGN.md says the floor covers simultaneous orders but doesn't say how. ADR-005 makes it a set of sides.

## Decision

Amend DESIGN.md as follows, in the PR that accepts this ADR.

- **Content and licensing:**
  - Drop LANDWAR from the text and the table.
  - Replace the "Wargame core and period modules" row with: Sealed Orders, written by Nick, CC-BY-4.0, kept in its own repo ([njdaniel/sealed-orders](https://github.com/njdaniel/sealed-orders)); its Chartroom package may live in either repo.
  - Make the matching edits in CLAUDE.md (Licensing) and `rulesets/README.md`, which repeat the LANDWAR rule.
- **Entity model:** add "Tokens, the map and drawings stay free annotations outside the rules until a ruleset needs them merged (ADR-005)."
- **Rules engine:**
  - Change "visible to all players" to "visible to every player who may see it. A roll made against hidden information is logged in full and shown to the other side when the information is revealed, and to everyone after the game."
  - Note that the floor is a set of sides (ADR-005), which is how simultaneous orders work.

## Alternatives considered

- **Keep Sealed Orders in this repo.** One place for everything, but the game is meant to be played on a physical table too, has its own license, and will change on its own schedule.
- **Leave "visible to all players" until M3.** Nothing in M2 hides a roll, but M2's formats are being shaped for M3 now, so the design doc should say where it's going.
- **Fold these into ADR-007.** ADR-007 was about drawing and the milestone order. These changes follow from the rules engine ADRs, so they're accepted with them.

## Consequences

- DESIGN.md matches ADR-004 and ADR-005.
- Invariant 3 is unchanged: every roll is still logged. Only who sees it, and when, depends on visibility.
- The LANDWAR CC-BY-SA rule disappears from the repo's instructions, since nothing here derives from it.
