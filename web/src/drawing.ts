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
 * `tail`. The head is 5 stroke widths long, and never less than half an
 * inch, so thin arrows still read as arrows.
 */
export function arrowHead(tail: Point, head: Point, widthIn: number): [Point, Point] {
  const len = Math.max(0.5, widthIn * 5);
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

/** The parts of a drawing that hit testing needs. */
export interface HitShape {
  kind: string;
  points: number[][];
  width_in: number;
  fill?: string;
  text?: string;
  size_in?: number;
}

/**
 * Whether p is on drawing d, within tolerance inches of what is drawn. A
 * filled box or oval is hit anywhere inside; an unfilled one only near its
 * outline, so you can reach what is under it. Text is hit inside a box
 * estimated from its length, as the canvas's own measure is not to hand.
 */
export function hits(d: HitShape, p: Point, tolerance: number): boolean {
  const pts: Point[] = d.points.map((q) => ({ x: q[0] ?? 0, y: q[1] ?? 0 }));
  const a = pts[0];
  if (!a) return false;
  const b = pts[1] ?? a;
  const reach = tolerance + d.width_in / 2;
  switch (d.kind) {
    case "rect": {
      const r = box(a, b);
      const inside = p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
      if (d.fill && inside) return true;
      const corners = [
        { x: r.x, y: r.y },
        { x: r.x + r.w, y: r.y },
        { x: r.x + r.w, y: r.y + r.h },
        { x: r.x, y: r.y + r.h },
        { x: r.x, y: r.y },
      ];
      return nearPolyline(corners, p, reach);
    }
    case "ellipse": {
      const r = box(a, b);
      const rx = r.w / 2;
      const ry = r.h / 2;
      const cx = r.x + rx;
      const cy = r.y + ry;
      if (rx === 0 || ry === 0) return nearPolyline([a, b], p, reach);
      const n = Math.hypot((p.x - cx) / rx, (p.y - cy) / ry);
      if (d.fill && n <= 1) return true;
      // Distance to the outline, close enough for picking.
      return Math.abs(n - 1) * Math.min(rx, ry) <= reach;
    }
    case "text": {
      const size = d.size_in ?? 1;
      const lines = (d.text ?? "").split("\n");
      const w = Math.max(...lines.map((l) => l.length)) * size * 0.6;
      const h = lines.length * size * 1.2;
      return p.x >= a.x - tolerance && p.x <= a.x + w + tolerance && p.y >= a.y - tolerance && p.y <= a.y + h + tolerance;
    }
    case "arrow": {
      const [l, r] = arrowHead(a, b, d.width_in);
      return nearPolyline([a, b], p, reach) || nearPolyline([l, b, r], p, reach);
    }
    default:
      return nearPolyline(pts, p, reach);
  }
}

function nearPolyline(pts: Point[], p: Point, reach: number): boolean {
  const first = pts[0];
  if (!first) return false;
  if (pts.length === 1) return Math.hypot(p.x - first.x, p.y - first.y) <= reach;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (a && b && distanceToSegment(p, a, b) <= reach) return true;
  }
  return false;
}

/** The id of the topmost drawing at p, or null. */
export function topmostAt<T extends HitShape & { id: string }>(drawings: T[], p: Point, tolerance: number): string | null {
  for (let i = drawings.length - 1; i >= 0; i--) {
    const d = drawings[i];
    if (d && hits(d, p, tolerance)) return d.id;
  }
  return null;
}
