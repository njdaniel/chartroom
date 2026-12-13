// Geometry for drawings (ADR-007): turning a freehand stroke into the points
// sent to the server, and the outline of an arrow's head. Pure, so it is
// tested without a canvas.

import type { Point } from "./camera";

/** The most points a pen stroke may have (session.MaxPenPoints). */
export const maxPenPoints = 2000;

/** Coordinates are sent rounded to this many inches. */
export const step = 0.01;

/** Rounds v to the nearest hundredth of an inch, without -0. */
export function round(v: number): number {
  return Math.round(v / step) * step + 0;
}

/**
 * Makes a freehand stroke ready to send: simplified so no point is further
 * than tolerance inches from the line it lies on, rounded to 1/100 in, with
 * repeated points dropped, and at most maxPenPoints long. A single click
 * becomes a dot: two equal points.
 */
export function prepareStroke(raw: Point[], tolerance: number): [number, number][] {
  if (raw.length === 0) return [];
  let tol = Math.max(tolerance, step / 2);
  let pts = dedupe(simplify(raw, tol).map(roundPoint));
  while (pts.length > maxPenPoints) {
    tol *= 2;
    pts = dedupe(simplify(raw, tol).map(roundPoint));
  }
  const only = pts.length === 1 ? pts[0] : undefined;
  if (only) pts.push(only);
  return pts.map((p) => [p.x, p.y]);
}

function roundPoint(p: Point): Point {
  return { x: round(p.x), y: round(p.y) };
}

function dedupe(pts: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) out.push(p);
  }
  return out;
}

/** Ramer–Douglas–Peucker simplification, without recursion. */
export function simplify(pts: Point[], tolerance: number): Point[] {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  for (let span = stack.pop(); span; span = stack.pop()) {
    const [a, b] = span;
    const pa = pts[a];
    const pb = pts[b];
    if (!pa || !pb) continue;
    let worst = -1;
    let worstDist = tolerance;
    for (let i = a + 1; i < b; i++) {
      const p = pts[i];
      if (!p) continue;
      const d = distanceToSegment(p, pa, pb);
      if (d > worstDist) {
        worst = i;
        worstDist = d;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return pts.filter((_, i) => keep[i] === 1);
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * The two back corners of an arrow's head at `head`, pointing away from
 * `tail`. The head is 4 stroke widths long, and never less than a quarter
 * inch, so thin arrows still read as arrows.
 */
export function arrowHead(tail: Point, head: Point, widthIn: number): [Point, Point] {
  const len = Math.max(0.25, widthIn * 4);
  const angle = Math.atan2(head.y - tail.y, head.x - tail.x);
  const spread = Math.PI / 7;
  return [
    { x: head.x - len * Math.cos(angle - spread), y: head.y - len * Math.sin(angle - spread) },
    { x: head.x - len * Math.cos(angle + spread), y: head.y - len * Math.sin(angle + spread) },
  ];
}

/** The box with corners a and b, whichever way round they are. */
export function box(a: Point, b: Point): { x: number; y: number; w: number; h: number } {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}
