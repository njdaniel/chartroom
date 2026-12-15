// The table, drawn with PixiJS. World units are inches. The view shows what
// the server has confirmed: dragging a token draws a ghost, and the token
// itself moves only when its token.moved event arrives (ADR-003).
//
// It renders only when something changes: every change calls invalidate(),
// which draws one frame. An idle table costs no CPU.

import { Application, Container, Graphics, Sprite, Text, Texture, type FederatedPointerEvent } from "pixi.js";
import { fit, pan, toScreen, toWorld, zoomAt, type Camera, type Point } from "./camera";
import type { Outcome } from "./connection";
import { arrowHead, box, prepareStroke, round, topmostAt } from "./drawing";
import type { Drawing, Grid, IntentData, MapLoaded, Pose, State, Token } from "./protocol";

/** A new drawing, as sent to the server. */
type DrawingAdd = IntentData["drawing.add"];
import { distanceIn, formatInches } from "./ruler";
import { surfaceOf } from "./surface";

export interface TableOptions {
  /** Asks the server to move a token. The ghost stays until it settles. */
  move(tokenId: string, to: Pose): Promise<Outcome>;
  /** A token was clicked (not dragged), or the background was (null). */
  select(tokenId: string | null): void;
  /** Asks the server to add a drawing. Its ghost stays until it settles. */
  draw(shape: DrawingAdd): Promise<Outcome>;
  /** Asks for a text note's words; null if the person cancels. */
  askText(): Promise<string | null>;
  /** Asks the server to erase a drawing. */
  erase(drawingId: string): Promise<Outcome>;
}

/** What a drag on the table does: move tokens and pan, or draw. */
export type Tool = "move" | "pen" | "line" | "arrow" | "rect" | "ellipse" | "text" | "erase";

/** Tools drawn by dragging from one point to another. */
type TwoPointTool = "line" | "arrow" | "rect" | "ellipse";

/** The style for new drawings. */
export interface PenStyle {
  color: string; // "#rrggbb"
  widthIn: number;
  /** Fill rectangles and ellipses with a faint wash of the colour. */
  fill: boolean;
  /** Text height in inches. */
  textIn: number;
}

const background = 0x1d2023;
const tableColor = 0x2a2e33; // the plain table shown before a map is loaded
const lineColor = 0xe8e6e3;
const rulerColor = 0xffc94d;
const detail = 100; // token bodies are drawn at this many units per inch
const fillAlpha = 0.3; // filled shapes are a wash, so the map shows through

export class TableView {
  private readonly app = new Application();
  private readonly world = new Container(); // inches; moved and scaled by the camera
  private readonly mapLayer = new Container();
  private readonly gridLayer = new Graphics();
  private readonly drawingLayer = new Container(); // above the map and grid, below tokens (ADR-007)
  private readonly pendingLayer = new Container(); // your drawings the server has not confirmed yet
  private readonly tokenLayer = new Container();
  private readonly ghostLayer = new Container();
  private readonly rulerLine = new Graphics();
  private readonly overlay = new Container(); // screen pixels: labels stay sharp at any zoom
  private readonly rulerLabel = new Text({ text: "", style: { fontSize: 14, fill: rulerColor, fontWeight: "bold" } });

  private camera: Camera = { x: 40, y: 40, scale: 40 };
  // What the camera was last fitted to: "" before the first state, "empty"
  // for the plain table, or a map asset. The view refits once when the first
  // map replaces the plain table, and otherwise leaves the camera alone.
  private fittedTo = "";
  private state: State | null = null;
  private mapAsset = "";
  private textures = new Map<string, Promise<Texture>>();
  private labels = new Map<string, Text>();
  private selected: string | null = null;

  private drag:
    | { kind: "token"; token: Token; offset: Point; ghost: Container }
    | { kind: "pan"; last: Point; moved: boolean }
    | { kind: "ruler"; from: Point }
    | { kind: "stroke"; raw: Point[]; ghost: Graphics }
    | { kind: "shape"; tool: TwoPointTool; from: Point; ghost: Container | null }
    | { kind: "erase"; done: Set<string> }
    | null = null;
  rulerMode = false;
  tool: Tool = "move";
  pen: PenStyle = { color: "#ffcc4d", widthIn: 0.1, fill: false, textIn: 1 };
  private drawnKey = ""; // the drawings last drawn, so unchanged state skips a redraw
  private frame = 0; // the pending animation frame, or 0

  constructor(private readonly opts: TableOptions) {}

  async mount(el: HTMLElement): Promise<void> {
    await this.app.init({ resizeTo: el, background, antialias: true, autoDensity: true, resolution: window.devicePixelRatio, autoStart: false });
    this.app.ticker.stop(); // frames are drawn by invalidate()
    el.appendChild(this.app.canvas);

    this.world.addChild(this.mapLayer, this.gridLayer, this.drawingLayer, this.pendingLayer, this.tokenLayer, this.ghostLayer, this.rulerLine);
    this.rulerLabel.visible = false;
    this.overlay.addChild(this.rulerLabel);
    this.app.stage.addChild(this.world, this.overlay);

    const stage = this.app.stage;
    stage.eventMode = "static";
    stage.hitArea = this.app.screen;
    stage.on("pointerdown", (e) => {
      this.pointerDown(e);
      this.invalidate();
    });
    stage.on("globalpointermove", (e) => {
      if (!this.drag) return;
      this.pointerMove(e);
      this.invalidate();
    });
    for (const type of ["pointerup", "pointerupoutside"] as const) {
      stage.on(type, (e) => {
        this.pointerUp(e);
        this.invalidate();
      });
    }
    this.app.canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.setCamera(zoomAt(this.camera, { x: e.offsetX, y: e.offsetY }, Math.exp(-e.deltaY * 0.0015)));
      },
      { passive: false },
    );
    this.app.renderer.on("resize", () => {
      this.layoutOverlay();
      this.invalidate();
    });
    this.applyCamera();
  }

  /** Draws a frame soon. Call after anything that changes what is shown. */
  private invalidate(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.app.render();
    });
  }

  /** Removes a ghost once the server has answered, and redraws. */
  private dropGhost(ghost: Container): void {
    ghost.destroy({ children: true });
    this.invalidate();
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.app.destroy(true, { children: true });
  }

  /** Shows state. Called after the welcome and after every event. */
  setState(state: State): void {
    this.state = state;
    const target = state.map ? state.map.asset : "empty";
    if (this.fittedTo === "" || (this.fittedTo === "empty" && target !== "empty")) {
      this.recenter();
      this.fittedTo = target;
    }
    this.drawMap(state.map);
    this.drawDrawings(state.drawings);
    this.drawTokens(state.tokens);
    this.layoutOverlay();
    this.invalidate();
  }

  /** Highlights a token, or none. */
  setSelected(tokenId: string | null): void {
    this.selected = tokenId;
    if (this.state) this.drawTokens(this.state.tokens);
    this.invalidate();
  }

  /** Where a world point is on the page, in CSS pixels. */
  toPage(p: Point): Point {
    const rect = this.app.canvas.getBoundingClientRect();
    const s = toScreen(this.camera, p);
    return { x: rect.left + s.x, y: rect.top + s.y };
  }

  /** The world point at the middle of the view, where new tokens go. */
  viewCentre(): Point {
    return toWorld(this.camera, { x: this.app.screen.width / 2, y: this.app.screen.height / 2 });
  }

  /** Fits the camera to the map, or to the plain table if there is no map. */
  recenter(): void {
    const surface = surfaceOf(this.state?.map ?? null);
    this.setCamera(fit(surface.widthIn, surface.heightIn, this.app.screen));
  }

  private setCamera(c: Camera): void {
    this.camera = c;
    this.applyCamera();
  }

  private applyCamera(): void {
    this.world.position.set(this.camera.x, this.camera.y);
    this.world.scale.set(this.camera.scale);
    this.layoutOverlay();
    this.invalidate();
  }

  private drawMap(map: MapLoaded | null): void {
    const asset = map?.asset ?? "";
    if (asset !== this.mapAsset) {
      this.mapAsset = asset;
      this.mapLayer.removeChildren().forEach((c) => c.destroy());
      if (map) {
        void this.texture(map.asset).then((tex) => {
          if (this.mapAsset !== map.asset) return; // replaced while loading
          const sprite = new Sprite(tex);
          sprite.width = map.width_in;
          sprite.height = map.height_in;
          this.mapLayer.addChild(sprite);
          this.invalidate();
        });
      }
    }
    this.gridLayer.clear();
    const surface = surfaceOf(map);
    if (surface.empty) this.gridLayer.rect(0, 0, surface.widthIn, surface.heightIn).fill(tableColor);
    // The edge, so a map image that has not loaded yet still shows where the table is.
    this.gridLayer.rect(0, 0, surface.widthIn, surface.heightIn).stroke({ width: 0.04, color: lineColor, alpha: 0.5 });
    if (surface.grid) drawGrid(this.gridLayer, surface.grid, surface.widthIn, surface.heightIn);
  }

  private drawDrawings(drawings: Drawing[]): void {
    // Drawings never change once logged, so the ids in order say it all.
    const key = drawings.map((d) => d.id).join(",");
    if (key === this.drawnKey) return;
    this.drawnKey = key;
    this.drawingLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    for (const d of drawings) this.drawingLayer.addChild(shapeView(d, 1));
  }

  private drawTokens(tokens: Record<string, Token>): void {
    this.tokenLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    for (const [id, label] of this.labels) {
      if (!(id in tokens)) {
        label.destroy();
        this.labels.delete(id);
      }
    }
    for (const t of Object.values(tokens)) {
      const piece = this.piece(t, 1);
      if (t.id === this.selected) {
        const ring = new Graphics().circle(0, 0, (t.size_in / 2 + 0.12) * detail).stroke({ width: 0.08 * detail, color: rulerColor });
        ring.scale.set(1 / detail);
        piece.addChildAt(ring, 0);
      }
      piece.eventMode = "static";
      piece.cursor = "grab";
      piece.on("pointerdown", (e) => {
        if (this.rulerMode || e.shiftKey || this.tool !== "move") return; // let the stage start a ruler or a drawing
        e.stopPropagation();
        const p = toWorld(this.camera, e.global);
        const ghost = this.piece(t, 0.45);
        this.ghostLayer.addChild(ghost);
        this.drag = { kind: "token", token: t, offset: { x: p.x - t.pose.x, y: p.y - t.pose.y }, ghost };
      });
      this.tokenLayer.addChild(piece);

      let label = this.labels.get(t.id);
      if (!label) {
        label = new Text({ text: "", style: { fontSize: 13, fill: lineColor, stroke: { color: background, width: 3 } } });
        label.anchor.set(0.5, 0);
        this.labels.set(t.id, label);
        this.overlay.addChild(label);
      }
      label.text = t.label;
    }
  }

  /** A token's body: a disc in its colour (or its image), with a facing mark. */
  private piece(t: Token, alpha: number): Container {
    const c = new Container({ alpha });
    c.position.set(t.pose.x, t.pose.y);
    c.rotation = (t.pose.rotation * Math.PI) / 180; // clockwise from north, as on screen
    // Drawn in hundredths of an inch and scaled down: PixiJS picks how
    // smooth a circle is from its radius before scaling.
    const body = new Container({ scale: 1 / detail });
    c.addChild(body);
    const r = (t.size_in / 2) * detail;
    body.addChild(new Graphics().circle(0, 0, r).fill(t.color).stroke({ width: 0.05 * detail, color: background }));
    if (t.asset) {
      const mask = new Graphics().circle(0, 0, r).fill(0xffffff);
      body.addChild(mask);
      void this.texture(t.asset).then((tex) => {
        if (c.destroyed) return;
        const img = new Sprite({ texture: tex, anchor: 0.5, width: 2 * r, height: 2 * r });
        img.mask = mask;
        body.addChildAt(img, 1);
        this.invalidate();
      });
    }
    body.addChild(new Graphics().moveTo(0, 0).lineTo(0, -r).stroke({ width: Math.max(0.04 * detail, r * 0.12), color: lineColor }));
    return c;
  }

  private texture(hash: string): Promise<Texture> {
    let tex = this.textures.get(hash);
    if (!tex) {
      // Assets are named by hash with no extension, so load them as images
      // directly rather than through PixiJS's extension-based loader.
      const img = new Image();
      img.src = `/assets/${hash}`;
      tex = img.decode().then(() => Texture.from(img));
      this.textures.set(hash, tex);
    }
    return tex;
  }

  /** Puts screen-space labels under their tokens, and the ruler's label at its end. */
  private layoutOverlay(): void {
    const tokens = this.state?.tokens ?? {};
    for (const [id, label] of this.labels) {
      const t = tokens[id];
      if (!t) continue;
      label.position.set(
        t.pose.x * this.camera.scale + this.camera.x,
        (t.pose.y + t.size_in / 2) * this.camera.scale + this.camera.y + 2,
      );
    }
  }

  private pointerDown(e: FederatedPointerEvent): void {
    const p = toWorld(this.camera, e.global);
    if (this.rulerMode || e.shiftKey) {
      this.drag = { kind: "ruler", from: p };
      this.drawRuler(p, p, e.global);
    } else if (this.tool === "pen") {
      this.clearRuler();
      const ghost = new Graphics();
      this.pendingLayer.addChild(ghost);
      this.drag = { kind: "stroke", raw: [p], ghost };
      this.drawStroke(this.drag.raw, ghost);
    } else if (this.tool === "text") {
      this.clearRuler();
      void this.placeText(p);
    } else if (this.tool === "erase") {
      this.clearRuler();
      this.drag = { kind: "erase", done: new Set() };
      this.eraseAt(p, this.drag.done);
    } else if (this.tool !== "move") {
      this.clearRuler();
      this.drag = { kind: "shape", tool: this.tool, from: p, ghost: null };
    } else {
      this.clearRuler();
      this.drag = { kind: "pan", last: { x: e.global.x, y: e.global.y }, moved: false };
    }
  }

  private pointerMove(e: FederatedPointerEvent): void {
    const d = this.drag;
    if (!d) return;
    switch (d.kind) {
      case "token": {
        const p = toWorld(this.camera, e.global);
        d.ghost.position.set(p.x - d.offset.x, p.y - d.offset.y);
        break;
      }
      case "pan":
        d.moved = true;
        this.setCamera(pan(this.camera, e.global.x - d.last.x, e.global.y - d.last.y));
        d.last = { x: e.global.x, y: e.global.y };
        break;
      case "ruler":
        this.drawRuler(d.from, toWorld(this.camera, e.global), e.global);
        break;
      case "stroke":
        d.raw.push(toWorld(this.camera, e.global));
        this.drawStroke(d.raw, d.ghost);
        break;
      case "erase":
        this.eraseAt(toWorld(this.camera, e.global), d.done);
        break;
      case "shape": {
        d.ghost?.destroy({ children: true });
        d.ghost = shapeView(this.twoPointShape(d.tool, d.from, toWorld(this.camera, e.global)), 0.8);
        this.pendingLayer.addChild(d.ghost);
        break;
      }
    }
  }

  /**
   * Erases the topmost drawing at p, if there is one and this drag has not
   * erased it already. Dragging the eraser erases everything it touches.
   */
  private eraseAt(p: Point, done: Set<string>): void {
    const id = topmostAt(
      (this.state?.drawings ?? []).filter((d) => !done.has(d.id)),
      p,
      6 / this.camera.scale, // within 6 screen pixels
    );
    if (!id) return;
    done.add(id);
    void this.opts.erase(id);
  }

  /** A line, arrow, rectangle or ellipse from a to b, in the current style. */
  private twoPointShape(tool: TwoPointTool, a: Point, b: Point): DrawingAdd {
    const shape: DrawingAdd = {
      kind: tool,
      points: [
        [round(a.x), round(a.y)],
        [round(b.x), round(b.y)],
      ],
      color: this.pen.color,
      width_in: this.pen.widthIn,
    };
    if (this.pen.fill && (tool === "rect" || tool === "ellipse")) shape.fill = this.pen.color;
    return shape;
  }

  /** Sends a finished line, arrow, rectangle or ellipse, unless it has no size. */
  private finishShape(tool: TwoPointTool, from: Point, ghost: Container | null, to: Point): void {
    const shape = this.twoPointShape(tool, from, to);
    const [a, b] = shape.points;
    const flat = a?.[0] === b?.[0] && a?.[1] === b?.[1];
    if (!ghost || flat) {
      ghost?.destroy({ children: true });
      return;
    }
    ghost.alpha = 0.6;
    void this.opts.draw(shape).finally(() => this.dropGhost(ghost));
  }

  /** Asks for words and puts a text note with its top-left corner at p. */
  private async placeText(p: Point): Promise<void> {
    const words = (await this.opts.askText())?.trim();
    if (!words) return;
    const shape: DrawingAdd = {
      kind: "text",
      points: [[round(p.x), round(p.y)]],
      color: this.pen.color,
      width_in: this.pen.widthIn,
      text: words,
      size_in: this.pen.textIn,
    };
    const ghost = shapeView(shape, 0.6);
    this.pendingLayer.addChild(ghost);
    this.invalidate();
    void this.opts.draw(shape).finally(() => this.dropGhost(ghost));
  }

  /** Draws a stroke in progress, in the pen's style. */
  private drawStroke(raw: Point[], g: Graphics): void {
    g.clear();
    const first = raw[0];
    if (!first) return;
    if (raw.every((p) => p.x === first.x && p.y === first.y)) {
      g.circle(first.x, first.y, this.pen.widthIn / 2).fill(this.pen.color);
      return;
    }
    g.moveTo(first.x, first.y);
    for (const p of raw) g.lineTo(p.x, p.y);
    g.stroke({ width: this.pen.widthIn, color: this.pen.color, cap: "round", join: "round" });
  }

  /** Sends a finished stroke. Its ghost stays until the server answers. */
  private finishStroke(raw: Point[], ghost: Graphics): void {
    // Simplify to within half a screen pixel, so what you see is what is sent.
    const points = prepareStroke(raw, 0.5 / this.camera.scale);
    if (points.length < 2) {
      ghost.destroy();
      return;
    }
    const shape: DrawingAdd = { kind: "pen", points, color: this.pen.color, width_in: this.pen.widthIn };
    ghost.alpha = 0.6;
    void this.opts.draw(shape).finally(() => this.dropGhost(ghost));
  }

  private pointerUp(e?: FederatedPointerEvent): void {
    const d = this.drag;
    this.drag = null;
    if (d?.kind === "pan" && !d.moved) this.opts.select(null);
    if (d?.kind === "stroke") {
      this.finishStroke(d.raw, d.ghost);
      return;
    }
    if (d?.kind === "shape") {
      this.finishShape(d.tool, d.from, d.ghost, e ? toWorld(this.camera, e.global) : d.from);
      return;
    }
    if (d?.kind !== "token") return;
    const to = { x: d.ghost.x, y: d.ghost.y, rotation: d.token.pose.rotation };
    if (to.x === d.token.pose.x && to.y === d.token.pose.y) {
      d.ghost.destroy({ children: true });
      this.opts.select(d.token.id); // a click, not a drag
      return;
    }
    // The ghost stays where it was dropped until the server answers; the
    // token jumps there when its event arrives.
    void this.opts.move(d.token.id, to).finally(() => this.dropGhost(d.ghost));
  }

  private drawRuler(from: Point, to: Point, screen: Point): void {
    const w = 2 / this.camera.scale; // 2 pixels at any zoom
    this.rulerLine
      .clear()
      .moveTo(from.x, from.y)
      .lineTo(to.x, to.y)
      .stroke({ width: w, color: rulerColor })
      .circle(from.x, from.y, 3 * w)
      .fill(rulerColor);
    this.rulerLabel.text = formatInches(distanceIn(from, to));
    this.rulerLabel.position.set(screen.x + 12, screen.y + 12);
    this.rulerLabel.visible = true;
  }

  private clearRuler(): void {
    this.rulerLine.clear();
    this.rulerLabel.visible = false;
  }
}

/**
 * A drawing as PixiJS objects, in inches. Text is laid out in hundredths of
 * an inch and scaled down, like token bodies, so it stays sharp.
 */
function shapeView(d: DrawingAdd, alpha: number): Container {
  const pts = d.points.map((p: number[]) => ({ x: p[0] ?? 0, y: p[1] ?? 0 }));
  const [a, b] = [pts[0] ?? { x: 0, y: 0 }, pts[1] ?? pts[0] ?? { x: 0, y: 0 }];
  if (d.kind === "text") {
    const size = d.size_in ?? 1;
    const t = new Text({ text: d.text ?? "", style: { fontSize: size * detail, fill: d.color, fontWeight: "bold", lineHeight: size * detail * 1.2 } });
    t.scale.set(1 / detail);
    t.position.set(a.x, a.y);
    t.alpha = alpha;
    return t;
  }
  const g = new Graphics({ alpha });
  const stroke = { width: d.width_in, color: d.color, cap: "round" as const, join: "round" as const };
  switch (d.kind) {
    case "rect": {
      const r = box(a, b);
      g.rect(r.x, r.y, r.w, r.h);
      if (d.fill) g.fill({ color: d.fill, alpha: fillAlpha });
      g.stroke(stroke);
      break;
    }
    case "ellipse": {
      const r = box(a, b);
      g.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2);
      if (d.fill) g.fill({ color: d.fill, alpha: fillAlpha });
      g.stroke(stroke);
      break;
    }
    case "arrow": {
      const [l, r] = arrowHead(a, b, d.width_in);
      g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke(stroke);
      g.poly([b.x, b.y, l.x, l.y, r.x, r.y], true).fill(d.color).stroke(stroke);
      break;
    }
    default: {
      // pen and line: a polyline. A dot is two equal points, which a
      // stroke would not show, so it is a filled circle instead.
      if (pts.every((p) => p.x === a.x && p.y === a.y)) {
        g.circle(a.x, a.y, d.width_in / 2).fill(d.color);
        break;
      }
      g.moveTo(a.x, a.y);
      for (const p of pts.length > 1 ? pts.slice(1) : [a]) g.lineTo(p.x, p.y);
      g.stroke(stroke);
    }
  }
  return g;
}

/** Draws a square or hex grid over a width × height inch map. */
function drawGrid(g: Graphics, grid: Grid, width: number, height: number): void {
  const s = grid.size_in;
  const style = { width: 0.02, color: lineColor, alpha: 0.35 };
  if (grid.kind === "square") {
    const first = (origin: number) => origin - Math.floor(origin / s) * s;
    for (let x = first(grid.origin_x); x <= width; x += s) g.moveTo(x, 0).lineTo(x, height);
    for (let y = first(grid.origin_y); y <= height; y += s) g.moveTo(0, y).lineTo(width, y);
    g.stroke(style);
    return;
  }
  // Pointy-top hexes, size_in across the flats.
  const r = s / Math.sqrt(3);
  const rowStep = 1.5 * r;
  const startRow = Math.floor((0 - grid.origin_y) / rowStep) - 1;
  const endRow = Math.ceil((height - grid.origin_y) / rowStep) + 1;
  for (let row = startRow; row <= endRow; row++) {
    const cy = grid.origin_y + row * rowStep;
    const shift = row % 2 === 0 ? 0 : s / 2;
    const startCol = Math.floor((0 - grid.origin_x - shift) / s) - 1;
    const endCol = Math.ceil((width - grid.origin_x - shift) / s) + 1;
    for (let col = startCol; col <= endCol; col++) {
      const cx = grid.origin_x + shift + col * s;
      const pts: number[] = [];
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i + Math.PI / 6;
        pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
      }
      g.poly(pts, true);
    }
  }
  g.stroke(style);
}
