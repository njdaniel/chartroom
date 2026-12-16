# Chartroom

A self-hosted, open-source virtual tabletop for RPGs and miniature wargames, where every game is a ruleset package and AI can sit at the table.

- One engine for 5e, homebrew RPGs, and wargames from ancients to grimdark sci-fi
- A continuous, measured table, with optional square and hex grids
- Rules as data plus sandboxed Starlark scripts, with server-side dice and a replayable event log
- AI co-GMs, NPCs, and opponents through MCP, with every ruling logged
- Homebrew rules tested by simulated games before they reach the table

**Status:** in development. M0 (a shared table) is done; M1 (drawing together) is in review. See [`docs/DESIGN.md`](docs/DESIGN.md) for the design and the milestones.

## Running it

Go 1.25+ and Node 24+.

```sh
make build
./bin/chartroomd -addr 127.0.0.1:8080 -data data
```

Open http://127.0.0.1:8080, start a session, and share its link with the people at your table. For development, `make dev` runs the server and a live-reloading client on http://localhost:5173.

## Drawing on the table

A new room starts as a plain 48 × 36 in table with a 1 in grid. Load a map from the side panel to draw on that instead.

| Tool | Key | How |
| --- | --- | --- |
| Move | M or Esc | Drag tokens, and drag the table to pan |
| Pen | P | Draw freehand; a click draws a dot |
| Line | L | Drag from one end to the other |
| Arrow | A | Drag from the tail to the head |
| Box | R | Drag from corner to corner |
| Oval | E | Drag from corner to corner of its box |
| Text | T | Click where the note starts, then type it |
| Erase | X | Click a drawing, or drag across several |

- The colour, the line width, and **Fill** apply to what you draw next. Text height follows the line width: 0.5, 1 or 2 in.
- **Undo** and **Redo** (Ctrl+Z, and Ctrl+Shift+Z or Ctrl+Y; ⌘ on macOS) undo your own drawing actions only. Anyone can erase anything, but your undo never brings back something another person erased, or erases something they restored.
- Undo history is kept by the server, so it survives a reload or a restart.
- Everyone at the table sees a drawing when it is finished. Hold Shift and drag, or use **Ruler**, to measure with any tool.

## License

Engine code is licensed under AGPL-3.0. Rules content under `rulesets/` is CC-BY-4.0 unless a file says otherwise. When 5e support lands, the required attribution for the System Reference Document version used will be added here.
