import { describe, expect, it } from "vitest";
import { arrowHead, box, hits, maxPenPoints, prepareStroke, round, simplify, topmostAt } from "./drawing";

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

describe("hits", () => {
  const line = { kind: "line", points: [[0, 0], [10, 0]], width_in: 0.1 };

  it("finds a line within reach, and not beyond", () => {
    expect(hits(line, { x: 5, y: 0.2 }, 0.2)).toBe(true);
    expect(hits(line, { x: 5, y: 0.5 }, 0.2)).toBe(false);
    expect(hits(line, { x: 10.2, y: 0 }, 0.2)).toBe(true);
  });

  it("finds a dot", () => {
    expect(hits({ kind: "pen", points: [[3, 3], [3, 3]], width_in: 0.1 }, { x: 3.1, y: 3 }, 0.1)).toBe(true);
  });

  it("hits a filled box inside, an unfilled one only at its edge", () => {
    const open = { kind: "rect", points: [[0, 0], [10, 10]], width_in: 0.1 };
    expect(hits(open, { x: 5, y: 5 }, 0.2)).toBe(false);
    expect(hits(open, { x: 10.1, y: 5 }, 0.2)).toBe(true);
    expect(hits({ ...open, fill: "#000000" }, { x: 5, y: 5 }, 0.2)).toBe(true);
  });

  it("hits an oval at its outline, or inside if filled", () => {
    const oval = { kind: "ellipse", points: [[0, 0], [10, 6]], width_in: 0.1 };
    expect(hits(oval, { x: 5, y: 3 }, 0.2)).toBe(false);
    expect(hits(oval, { x: 10, y: 3 }, 0.2)).toBe(true);
    expect(hits(oval, { x: 5, y: 0.05 }, 0.2)).toBe(true);
    expect(hits({ ...oval, fill: "#000000" }, { x: 5, y: 3 }, 0.2)).toBe(true);
  });

  it("hits text inside its estimated box", () => {
    const note = { kind: "text", points: [[2, 2]], width_in: 0.1, text: "Hold the ridge", size_in: 1 };
    expect(hits(note, { x: 4, y: 2.5 }, 0.1)).toBe(true);
    expect(hits(note, { x: 4, y: 4 }, 0.1)).toBe(false);
  });

  it("hits an arrow's head as well as its shaft", () => {
    const arrow = { kind: "arrow", points: [[0, 0], [10, 0]], width_in: 0.1 };
    const [l] = arrowHead({ x: 0, y: 0 }, { x: 10, y: 0 }, 0.1);
    expect(hits(arrow, l, 0.05)).toBe(true);
  });
});

describe("topmostAt", () => {
  it("picks the last-drawn drawing under the point", () => {
    const under = { id: "d_1", kind: "line", points: [[0, 0], [10, 0]], width_in: 0.1 };
    const over = { id: "d_2", kind: "line", points: [[5, -5], [5, 5]], width_in: 0.1 };
    expect(topmostAt([under, over], { x: 5, y: 0 }, 0.2)).toBe("d_2");
    expect(topmostAt([under, over], { x: 1, y: 0 }, 0.2)).toBe("d_1");
    expect(topmostAt([under, over], { x: 1, y: 3 }, 0.2)).toBeNull();
  });
});
