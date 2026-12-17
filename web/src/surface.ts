// The table's surface: the loaded map, or a plain gridded table when there
// is none (ADR-007, "The empty table"). The empty table is drawn only by the
// client; it is not in the log.

import type { Grid, MapLoaded } from "./protocol";

export interface Surface {
  widthIn: number;
  heightIn: number;
  grid: Grid | null;
  /** True for the plain table shown before any map is loaded. */
  empty: boolean;
}

/** The plain table: 48 × 36 in with a 1 in square grid. */
export const emptyTable: Surface = {
  widthIn: 48,
  heightIn: 36,
  grid: { kind: "square", size_in: 1, origin_x: 0, origin_y: 0 },
  empty: true,
};

/** Returns what to draw under the tokens for map, which may be null. */
export function surfaceOf(map: MapLoaded | null): Surface {
  if (!map) return emptyTable;
  return { widthIn: map.width_in, heightIn: map.height_in, grid: map.grid ?? null, empty: false };
}
