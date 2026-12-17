// The client's copy of the table: the welcome state, with each event folded
// in as it arrives. It mirrors the server's fold (internal/table), but only
// for display: the server has already checked every event.

import type { Drawing, KnownEvent, State } from "./protocol";

/**
 * Returns state with e applied. state is not changed. Events at or before
 * state.seq are ignored. Gaps in seq are normal: they are events this seat
 * may not see.
 */
export function applyEvent(state: State, e: KnownEvent): State {
  if (e.seq <= state.seq) {
    return state;
  }
  const s: State = { ...state, seq: e.seq };
  switch (e.type) {
    case "seat.joined":
      s.seats = {
        ...s.seats,
        [e.data.seat_id]: { id: e.data.seat_id, display_name: e.data.display_name, role: e.data.role },
      };
      break;
    case "map.loaded":
      s.map = e.data;
      break;
    case "token.placed": {
      const d = e.data;
      s.tokens = {
        ...s.tokens,
        [d.token_id]: {
          id: d.token_id,
          label: d.label,
          color: d.color,
          ...(d.asset ? { asset: d.asset } : {}),
          pose: { x: d.x, y: d.y, rotation: d.rotation },
          size_in: d.size_in,
        },
      };
      break;
    }
    case "token.moved": {
      const t = s.tokens[e.data.token_id];
      if (t) {
        s.tokens = { ...s.tokens, [t.id]: { ...t, pose: e.data.to } };
      }
      break;
    }
    case "token.removed": {
      const gone = e.data.token_id;
      s.tokens = Object.fromEntries(Object.entries(s.tokens).filter(([id]) => id !== gone));
      break;
    }
    case "dice.rolled":
      s.rolls = [...s.rolls, { seq: e.seq, seat: e.seat ?? "", ...e.data }];
      break;
    case "drawing.added": {
      // The event's own seq is the drawing's place in draw order (ADR-007).
      const d = e.data;
      const drawing: Drawing = { id: d.drawing_id, seat: e.seat ?? "", order: e.seq, kind: d.kind, points: d.points, color: d.color, width_in: d.width_in };
      if (d.fill !== undefined) drawing.fill = d.fill;
      if (d.text !== undefined) drawing.text = d.text;
      if (d.size_in !== undefined) drawing.size_in = d.size_in;
      s.drawings = inOrder([...s.drawings, drawing]);
      break;
    }
    case "drawing.removed":
      s.drawings = s.drawings.filter((d) => d.id !== e.data.drawing_id);
      break;
    case "drawing.restored":
      s.drawings = inOrder([...s.drawings.filter((d) => d.id !== e.data.drawing_id), e.data.drawing]);
      break;
    default: {
      // A compile error here means EventData has a type this switch misses.
      const unhandled: never = e;
      return unhandled;
    }
  }
  return s;
}

/** Sorts drawings into draw order: a restored drawing goes back in its place. */
function inOrder(drawings: Drawing[]): Drawing[] {
  return drawings.sort((a, b) => a.order - b.order);
}
