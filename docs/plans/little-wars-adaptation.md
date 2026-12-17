# Little Wars on Chartroom: the adaptation (proposed)

**For:** M2 (Rules engine), the first ruleset, `rulesets/little_wars`.
**Source:** H. G. Wells, *Little Wars* (1913), public domain ([Project Gutenberg #3691](https://www.gutenberg.org/ebooks/3691)), chapter III, "The Game".
**License of our package:** CC-BY-4.0, with attribution to Wells. The rules text is public domain; our adaptation and its numbers are our own.
**Revised:** 2026-12-13, after review against the Gutenberg text, with Nick's decisions on prisoners, cover and scope. Renumbered 2026-12-17: the rules engine is now M2 and Sealed Orders M3 (ADR-007).

Wells's game is played on a floor with toy soldiers and spring-loaded cannons that fire wooden cylinders. A figure the shot knocks over is dead. Most of his rules are measured and counted, so they carry over exactly. Firing can't, so it needs a digital replacement, and that's the main decision here. A few other rules are simplified for M2, and each simplification is marked. Rules content is an ADR-000 sign-off item (7), so this document asks for sign-off on each adaptation.

Quotes are from chapter III. "Wells:" is his rule. "Chartroom:" is what the package does.

## What carries over exactly

| Rule | Wells | Chartroom |
| --- | --- | --- |
| Moves alternate | Players take alternate moves; they "toss for the first move". | The first move is decided by a logged `1d2`. |
| Infantry | "may be moved a foot or any less distance at each move" | Up to 12 in per move, measured centre to centre from where it started the move. |
| Cavalry | "two feet or any less distance" | Up to 24 in. |
| Spacing | "A space of one-sixteenth of an inch should be kept between" men, and between a man and any gun or other object. | A move that leaves bases closer than 1/16 in is refused, except men moving into contact with enemy men. |
| Guns First | "a player must move or fire his guns if he wants to do so, before moving his men. To this rule of 'Guns First' there is to be no exception." | Each move has a `guns` phase, then a `men` phase. Gun actions are refused in `men`. |
| No early fire | "Guns must not be fired before the second move of the first player" | Firing is refused before the first player's second move. |
| Gun in action | needs "at least four men of its own side within six inches of it", or it "can neither be moved nor fired" | The same, measured edge to edge. |
| Gun moves or fires | "can either be moved or fired at each move, but not both" | The same. |
| Moving a gun | at least four of its men "must move up with it"; "two feet" if at least four are cavalry, otherwise "one foot" | One `move_gun` action moves the gun and four or more crew together, up to 24 in with four or more cavalry, otherwise 12 in. |
| Shots per move | "as many as four shots in each move" | Up to 4 `fire` actions per gun per move. |
| After firing | the gun is left "pointing in the direction of the last shot", with two men "at the end of the trail of the gun" | The same: the gun keeps its last aim, and two crew are placed behind its trail. |
| Melee trigger | at the end of a move, men of the moving side "in contact" with enemy men; contact is "one-eighth of an inch or closer" | At the end of a move, bases 1/8 in apart or less are in contact. Men in contact stay where they are until the move ends. |
| Who fights | "All the men in contact, and any other men within six inches of the men in contact" | The same, edge to edge, both sides. |
| Equal numbers | "all the men on both sides are killed" | The same. |
| Isolated inferior force | "as many men become prisoners as the inferior force is less in numbers than the superior force, and the rest kill each a man and are killed"; in other words, the two "kill each other off, man for man, until one force is double the other, which is then taken prisoner" | The same. When the superior force is already at least double, the whole inferior force is taken and nobody dies. |
| Supported inferior force | "each man of the inferior force kills a man of the superior force and is himself killed" | The same. |
| Isolation | less than half its number of own men "within a move of it" | See decision 4. |
| Gun capture | no man of its side within six inches, and at least four enemy men "have moved up to it and have passed its wheel axis" | The same, with the wheel axis being the gun base's centre line across its facing. The gun changes side. |
| Victory | Fight to a Finish: "kill, capture, or drive over his back line the whole of the enemy's force" | The same. A man who crosses his own back line leaves the table and counts as driven off. |
| Scoring | "100 for the victory, and 10 for every gun you hold or are in a position to take, 1½ for every cavalry-man, 1 for every infantry-man still alive and uncaptured, ½ for every man of yours prisoner in the hands of the enemy, and ½ for every prisoner you have taken" | The same, shown live and final in `game.ended`. A gun is "in a position to take" when none of its side is within 6 in and at least one of yours is. |
| Draw | "If the battle is still undecided when both forces are reduced below fifteen men, the battle is drawn and the 100 points for victory are divided." For forces under 50 a side, "the minimum must be 10 a side." | The same, with the 100 points split 50 each. Our reading of the note is that the draw threshold drops to 10 for forces under 50 a side, so the default armies draw below 10 men each. |

## Simplified for M2

| Rule | Wells | Chartroom |
| --- | --- | --- |
| Prisoners | Prisoners are moved under escort, "one man within six inches of any number of prisoners up to seven"; they are freed if the escort is killed, and freed men must go back to their own back line to rearm. | Prisoners leave the table at once and are scored as prisoners. There is no escort, freeing or rearming (decision 8). |
| Army size | Equal forces, or 150 points chosen in secret (infantry 1, cavalry 1½, gun 10). | Fixed presets, the same for both sides (decision 3). No custom army builder. |
| Surrender | "Any isolated body may hoist the white flag and surrender at any time." | Not in M2. A player can still concede the game outside the rules. |

## Decisions for sign-off

### 1. Firing (the one real change)

Wells has no dice in firing: the physical shot decides. Chartroom needs a model that keeps what makes his firing work. Aiming matters, results scatter, and a shot can knock down more than one figure, friend or foe.

**Proposal.** The player aims each shot at a point on the table, at any range (Wells sets no limit).
1. **Scatter.** Roll `2d6-7` for the angle error, 2° per point (−10° to +10°), and `2d6-7` for the range error, 5% of the range per point (−25% to +25%). The result is where the shot lands. (`2d6-7` has the same spread as one die minus another, and the dice parser already accepts it.)
2. **Skid.** The shot then skids on along the same line for `1d6` inches.
3. **Casualties.** Every man (infantry or cavalry, either side) whose base the skid path touches, ¾ in wide, is killed, up to 3 men. A gun in the skid path isn't harmed. A building stops the shot where the path meets it.
4. **The flight path is clear.** Men between the gun and the landing point aren't hit. That is our rule: Wells lets only a gun's own men "lie down while the guns fire over them". The landing and skid already model what a real shot knocks over, so we don't also make the flight path deadly.
5. The cap of 3 men killed per shot is also ours. Wells has none, but a skid through a packed block would otherwise wipe out a whole unit.

Every roll is logged and labelled, such as "Gun 2, shot 3: scatter", and a `rule.noted` line says who fell.

These numbers are a first guess at Wells's spring guns, which were accurate at a few feet and erratic across a room. They are exactly what the simulator (homebrew and simulation, not yet scheduled) is for. *Alternatives:* a straight hit-roll per target (simple, but it loses aiming and friendly fire), or a 5e-style area template (closer to his Kriegspiel shells, but not to the main game).

### 2. Who chooses casualties

Wells: "the player who has just completed the move ... decides, when there is any choice, which men in the melee, both of his own and of his antagonist, shall die and which shall be prisoners." **Proposal:** at the end of a move with a melee, the moving side gets a `melee` phase. It picks the dead and the prisoners for each melee, with a suggested default (the men nearest the contact first), and either confirms the default in one click or changes it. *Alternative:* always use the default, which is simpler but drops a real choice.

### 3. The table, cover, and the armies

Wells's Country is a floor with books for hills and toy buildings, and he insists on cover: "too much cover is better than too little". Without it his guns "were altogether too predominant". M2 has no terrain engine (that arrives with Sealed Orders in M3).

**Proposal:**
- The table is 72 × 48 in (6 × 4 ft), with the back lines on the **short** edges, 72 in apart: six infantry moves. On the long edges they would be only 48 in apart, and cavalry could meet before any gun may fire.
- **Buildings** are neutral pieces from the package: rectangles that men and guns can't enter and that stop a shot. They need no terrain engine, because they're entities like any other. Setup places them from a layout preset, and the host can pick one of a few layouts.
- Hills, woods, rivers and line of sight wait for M3. The map image is decoration only.
- **Armies** are presets, the same for both sides. The default is Wells's recommended body for one gun on a 4 to 5 ft front: 22 infantry, 14 cavalry and 1 gun. A larger preset doubles it with 2 guns. Wells's 150-point army (60 infantry, 40 cavalry, 3 guns) would crowd this table at about 2.5 times his recommended density, so it isn't a preset.

### 4. "Within a move"

Wells defines isolation as less than half its number of own men within "a move" of it, without saying whose move: infantry move 12 in and cavalry 24 in. **Proposal:** use 12 in for everyone, measured from the points of contact. It's the stricter reading, and it doesn't make cavalry-heavy forces hard to isolate. Men in the melee themselves don't count as support. Wells's own example sets this: 13 men in a melee "with only five in support" are isolated, and against 19 attackers they lose 6 prisoners and 7 dead, killing 7.

### 5. Deployment

Wells: the first player places his men "along his back line", then the second player does the same. Men placed in front of or behind it "count ... as if they touched the back line at its nearest point". **Proposal:** setup lays both armies out in blocks within 4 in of their back lines. In a deployment phase, each side can rearrange its men within that strip, first player first, then the game starts. Each man's first move is measured from the back line, as Wells counts it, so the strip gives no free distance. The "curtain" variant, where both deploy unseen at once, needs hidden information and waits for fog of war.

### 6. Moving many men

A preset army is 37 to 74 figures. **Proposal:** the client lets you select many men (shift-click or drag a box) and move them together, as one `move_men` action. The server checks each man's own distance and spacing, so a block that's partly cavalry and partly infantry is limited by its infantry. Men who end in contact with the enemy stay where they are until the move ends.

### 7. What's left out of M2

- Wells's per-move time limits ("about a minute ... for moving 30 men").
- The Blow at the Rear and Defensive Game variants.
- The Country rules beyond buildings: hills, woods, rivers, and moving through them.
- Secret force selection behind the curtain, which is what Wells's 150-point game really is. It needs hidden information.
- Turning a moved gun's trail toward the enemy, and the other gun-handling details of chapter III beyond those listed above.
- Everything in chapter V and the Kriegspiel appendix.

The variants and the timer are easy additions later. The appendix is a different game.

### 8. Prisoners (decided)

Nick decided on 2026-12-13 that prisoners leave the table as soon as they're taken. They still score ½ to each side as Wells says. Escorts, freeing and rearming can come back in a later version of the package without any engine change.

## Tests the package ships

Each rule above gets a scenario in `tests/`. Some of them:
- Infantry moving 12.1 in is refused; 12 in is accepted. A man's first move is measured from his back line.
- Two men placed closer than 1/16 in are refused.
- A gun with three crew can't fire. With four it can, and it can't then move that move.
- Firing in the `men` phase is refused, and firing before the first player's second move is refused.
- Wells's melee example: 9 against 11, isolated, gives 2 prisoners and 7 dead each. 3 against 8, isolated, gives 3 prisoners and no dead. Equal numbers kill everyone. Supported inferior forces trade one for one.
- Wells's support example: 19 against 13 with five in support gives 6 prisoners, and 7 dead on each side.
- Prisoners leave the table and score ½ to each side.
- Gun capture needs four enemy men past the wheel axis and no defenders within 6 in, and the gun changes side.
- A shot that meets a building stops there.
- Fight to a Finish scoring for a known end state, a gun "in a position to take", and the draw rule with the points split.
- With a fixed seed, a shot lands at a known point and kills the men under its skid, including a friendly one.
