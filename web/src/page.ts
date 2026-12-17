// A session's page: ask for a display name if this browser has none, then
// connect and show the table.

import { Connection, type KeyValue, type Status } from "./connection";
import { h, nameKey, storage } from "./dom";
import { Panel } from "./panel";
import type { IntentData, Seat, State } from "./protocol";
import { TableView, type Tool } from "./table";

export async function showTable(root: HTMLElement, session: string): Promise<void> {
  const store: KeyValue = storage() ?? memoryStore();
  const displayName = store.getItem(nameKey) ?? (await askName(root));
  store.setItem(nameKey, displayName);

  const status = h("span", { class: "status" }, "Connecting…");
  const who = h("span", { class: "who" });
  const title = h("strong", {}, "");
  const rulerButton = h("button", { type: "button", "aria-pressed": "false", title: "Measure (or hold Shift and drag)" }, "Ruler");
  const fitButton = h("button", { type: "button", title: "Fit the table to the window" }, "Fit");
  const toolButtons: Record<Tool, HTMLButtonElement> = {
    move: h("button", { type: "button", "aria-pressed": "true", title: "Move tokens and pan (M)" }, "Move"),
    pen: h("button", { type: "button", "aria-pressed": "false", title: "Draw freehand (P)" }, "Pen"),
    line: h("button", { type: "button", "aria-pressed": "false", title: "Straight line (L)" }, "Line"),
    arrow: h("button", { type: "button", "aria-pressed": "false", title: "Arrow, drag from tail to head (A)" }, "Arrow"),
    rect: h("button", { type: "button", "aria-pressed": "false", title: "Rectangle (R)" }, "Box"),
    ellipse: h("button", { type: "button", "aria-pressed": "false", title: "Ellipse (E)" }, "Oval"),
    text: h("button", { type: "button", "aria-pressed": "false", title: "Text note: click where it starts (T)" }, "Text"),
    erase: h("button", { type: "button", "aria-pressed": "false", title: "Erase any drawing: click it, or drag across several (X)" }, "Erase"),
  };
  const toolKeys: Record<string, Tool> = { m: "move", p: "pen", l: "line", a: "arrow", r: "rect", e: "ellipse", t: "text", x: "erase" };
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const undoButton = h("button", { type: "button", title: `Undo your last drawing action (${mac ? "⌘Z" : "Ctrl+Z"})` }, "Undo");
  const redoButton = h("button", { type: "button", title: `Redo (${mac ? "⇧⌘Z" : "Ctrl+Shift+Z or Ctrl+Y"})` }, "Redo");
  const penColor = h("input", { type: "color", value: "#ffcc4d", "aria-label": "Drawing colour", title: "Drawing colour" });
  const penWidth = h(
    "select",
    { "aria-label": "Line width", title: "Line width" },
    h("option", { value: "0.05" }, "Thin"),
    h("option", { value: "0.1", selected: "" }, "Medium"),
    h("option", { value: "0.25" }, "Thick"),
  );
  const penFill = h("input", { type: "checkbox", "aria-label": "Fill boxes and ovals" });
  const drawTools = h(
    "span",
    { class: "draw-tools", role: "group", "aria-label": "Drawing" },
    ...Object.values(toolButtons),
    penColor,
    penWidth,
    h("label", { title: "Fill boxes and ovals with a wash of the colour" }, penFill, " Fill"),
    undoButton,
    redoButton,
  );
  const stage = h("div", { class: "stage" });
  const notice = h("div", { class: "notice", role: "status" });
  const sidebar = h("aside", { class: "panel" });

  root.replaceChildren(
    h(
      "div",
      { class: "table-page" },
      h("header", { class: "toolbar" }, h("a", { href: "/" }, "Lobby"), title, drawTools, rulerButton, fitButton, who, status),
      stage,
      sidebar,
      notice,
    ),
  );

  // Every intent goes through here, so a rejection always reaches the
  // person who sent it.
  const act = async <K extends keyof IntentData>(kind: K, data: IntentData[K]) => {
    const outcome = await conn.send(kind, data);
    if (!outcome.ok) show(notice, outcome.rejected.message);
    return outcome;
  };

  const view = new TableView({
    move: (tokenId, to) => act("token.move", { token_id: tokenId, x: to.x, y: to.y, rotation: to.rotation }),
    select: (tokenId) => {
      view.setSelected(tokenId);
      panel.select(tokenId);
    },
    draw: (shape) => act("drawing.add", shape),
    askText: () => Promise.resolve(window.prompt("Text for the note (up to 500 characters)")),
    erase: (drawingId) => act("drawing.erase", { drawing_id: drawingId }),
  });
  // Undo and redo touch only your own drawing actions, and the server keeps
  // the history, so they work after a reload (ADR-007). When there is
  // nothing to undo, the server says so.
  const undo = () => void act("drawing.undo", {});
  const redo = () => void act("drawing.redo", {});
  undoButton.addEventListener("click", undo);
  redoButton.addEventListener("click", redo);
  const panel = new Panel({ act, notify: (m) => show(notice, m), centre: () => view.viewCentre() });
  sidebar.replaceWith(panel.el);
  await view.mount(stage);

  const setTool = (tool: Tool) => {
    view.tool = tool;
    for (const [name, button] of Object.entries(toolButtons)) button.setAttribute("aria-pressed", String(name === tool));
    stage.dataset["tool"] = tool;
  };
  for (const [name, button] of Object.entries(toolButtons)) button.addEventListener("click", () => setTool(name as Tool));
  // Text size follows the line width: thin, medium and thick are 0.5, 1
  // and 2 in tall.
  const textSize: Record<string, number> = { "0.05": 0.5, "0.1": 1, "0.25": 2 };
  const setPen = () => {
    view.pen = { color: penColor.value, widthIn: Number(penWidth.value), fill: penFill.checked, textIn: textSize[penWidth.value] ?? 1 };
  };
  penColor.addEventListener("input", setPen);
  penWidth.addEventListener("change", setPen);
  penFill.addEventListener("change", setPen);
  setPen();

  document.addEventListener("keydown", (e) => {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement;
    if (typing) return;
    const cmd = mac ? e.metaKey : e.ctrlKey;
    if (cmd && !e.altKey) {
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) undo();
      else if ((key === "z" && e.shiftKey) || (key === "y" && !mac)) redo();
      else return;
      e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Delete" || e.key === "Backspace") panel.removeSelected();
    else if (e.key === "Escape") setTool("move");
    else if (toolKeys[e.key]) setTool(toolKeys[e.key] as Tool);
  });

  rulerButton.addEventListener("click", () => {
    view.rulerMode = !view.rulerMode;
    rulerButton.setAttribute("aria-pressed", String(view.rulerMode));
  });
  fitButton.addEventListener("click", () => view.recenter());

  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const conn = new Connection({
    url: `${proto}//${location.host}/ws`,
    session,
    displayName,
    storage: store,
    handlers: {
      state: (st, seat) => {
        document.title = `${st.name} · Chartroom`;
        title.textContent = st.name;
        who.textContent = `${seat.display_name} (${seat.role === "gm" ? "GM" : "player"})`;
        view.setState(st);
        panel.setState(st);
      },
      presence: (seats) => panel.setPresence(seats),
      status: (s) => {
        status.textContent = statusText(s);
        status.dataset["kind"] = s.kind;
      },
    },
  });
  conn.start();

  // A read-only handle for the end-to-end tests (e2e/), and for poking at
  // the table from the browser console. It exposes nothing the page does
  // not already have.
  (window as unknown as { chartroom: ChartroomHandle }).chartroom = {
    state: () => conn.state,
    seat: () => conn.seat,
    toPage: (x, y) => view.toPage({ x, y }),
  };
}

/** window.chartroom: see showTable. */
export interface ChartroomHandle {
  state(): State | null;
  seat(): Seat | null;
  toPage(x: number, y: number): { x: number; y: number };
}

function statusText(s: Status): string {
  switch (s.kind) {
    case "connecting":
      return "Connecting…";
    case "open":
      return "Connected";
    case "retrying":
      return `Reconnecting in ${Math.ceil(s.inMs / 1000)} s…`;
    case "failed":
      return s.message;
  }
}

let noticeTimer: ReturnType<typeof setTimeout> | undefined;

function show(el: HTMLElement, message: string): void {
  el.textContent = message;
  el.classList.add("shown");
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => el.classList.remove("shown"), 4000);
}

function askName(root: HTMLElement): Promise<string> {
  return new Promise((resolve) => {
    const input = h("input", { name: "display_name", required: "", maxlength: "40", "aria-label": "Your name", autofocus: "" });
    const form = h("form", { class: "create" }, input, h("button", { type: "submit" }, "Join"));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (name) resolve(name);
    });
    root.replaceChildren(h("main", { class: "lobby" }, h("h1", {}, "What should the table call you?"), form));
    input.focus();
  });
}

function memoryStore(): KeyValue {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}
