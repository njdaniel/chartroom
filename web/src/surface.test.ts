import { describe, expect, it } from "vitest";
import { emptyTable, surfaceOf } from "./surface";

describe("surfaceOf", () => {
  it("is the plain gridded table when no map is loaded", () => {
    const s = surfaceOf(null);
    expect(s).toBe(emptyTable);
    expect(s).toMatchObject({ widthIn: 48, heightIn: 36, empty: true });
    expect(s.grid).toEqual({ kind: "square", size_in: 1, origin_x: 0, origin_y: 0 });
  });

  it("is the map, with its own grid or none, once one is loaded", () => {
    const grid = { kind: "hex", size_in: 1.5, origin_x: 0.2, origin_y: 0 };
    expect(surfaceOf({ asset: "a".repeat(64), width_in: 24, height_in: 18, grid })).toEqual({
      widthIn: 24,
      heightIn: 18,
      grid,
      empty: false,
    });
    expect(surfaceOf({ asset: "a".repeat(64), width_in: 24, height_in: 18, grid: null }).grid).toBeNull();
  });
});
