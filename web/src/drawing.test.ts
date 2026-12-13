import { describe, expect, it } from "vitest";
import { arrowHead, box, maxPenPoints, prepareStroke, round, simplify } from "./drawing";

describe("round", () => {
  it("rounds to a hundredth of an inch, without -0", () => {
    expect(round(1.234)).toBeCloseTo(1.23, 10);
    expect(round(-0.004)).toBe(0);
    expect(Object.is(round(-0.004), -0)).toBe(false);
  });
});

describe("simplify", () => {
  it("drops points that lie on the line", () => {
    const line = Array.from({ length: 50 }, (_, i) => ({ x: i, y: 0 }));
    expect(simplify(line, 0.01)).toEqual([{ x: 0, y: 0 }, { x: 49, y: 0 }]);
  });

  it("keeps a corner", () => {
    const corner = [
      { x: 0, y: 0 },
      { x: 5, y: 0.001 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ];
    expect(simplify(corner, 0.01)).toEqual([corner[0], corner[2], corner[3]]);
  });
});

describe("prepareStroke", () => {
  it("rounds and drops repeated points", () => {
    const pts = prepareStroke(
      [
        { x: 0.001, y: 0.002 },
        { x: 0.003, y: 0.001 },
        { x: 1.006, y: 2.004 },
      ],
      0.001,
    );
    expect(pts).toHaveLength(2);
    expect(pts[0]).toEqual([0, 0]);
    expect(pts[1]?.[0]).toBeCloseTo(1.01, 10);
    expect(pts[1]?.[1]).toBeCloseTo(2, 10);
  });

  it("turns a click into a dot of two equal points", () => {
    expect(prepareStroke([{ x: 3, y: 4 }], 0.05)).toEqual([
      [3, 4],
      [3, 4],
    ]);
    expect(prepareStroke([], 0.05)).toEqual([]);
  });

  it("never sends more than the server allows", () => {
    // A zigzag that simplification cannot shrink at a small tolerance.
    const zigzag = Array.from({ length: 6000 }, (_, i) => ({ x: i * 0.1, y: (i % 2) * 0.5 }));
    const pts = prepareStroke(zigzag, 0.01);
    expect(pts.length).toBeLessThanOrEqual(maxPenPoints);
    expect(pts.length).toBeGreaterThanOrEqual(2);
  });
});

describe("arrowHead", () => {
  it("points back towards the tail, symmetric about the shaft", () => {
    const [l, r] = arrowHead({ x: 0, y: 0 }, { x: 10, y: 0 }, 0.1);
    expect(l.x).toBeLessThan(10);
    expect(r.x).toBeCloseTo(l.x, 10);
    expect(l.y).toBeCloseTo(-r.y, 10);
  });
});

describe("box", () => {
  it("is the same whichever corner comes first", () => {
    expect(box({ x: 5, y: 1 }, { x: 2, y: 7 })).toEqual({ x: 2, y: 1, w: 3, h: 6 });
  });
});
