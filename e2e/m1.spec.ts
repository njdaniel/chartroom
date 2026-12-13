// The M1 gate (DESIGN.md, ADR-007, issue #33): three browsers draw on one
// map with every tool, erase and undo their own work, and after a server
// restart all three show the same drawing, and each seat's undo still works.
//
// Needs bin/chartroomd built with the client embedded: `make build`, or run
// it all with `make e2e`.

import { expect, test, type Browser, type Page } from "@playwright/test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { State } from "../web/src/protocol";
import { binary, freePort, Server } from "./support";

// A 4 × 3 olive-green PNG, as the map image.
const mapPNG = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGOIyguAIwacHAAAng0hsxOwOAAAAABJRU5ErkJggg==";

let server: Server;
let dataDir: string;
const pageErrors: string[] = [];

test.beforeAll(async () => {
  if (!existsSync(binary)) throw new Error(`${binary} is missing: run \`make build\` first`);
  dataDir = mkdtempSync(join(tmpdir(), "chartroom-e2e-m1-"));
  server = new Server(await freePort(), dataDir);
  await server.start();
});

test.afterAll(async () => {
  await server.crash();
  rmSync(dataDir, { recursive: true, force: true });
});

const tableOf = (p: Page): Promise<State | null> => p.evaluate(() => window.chartroom?.state() ?? null);

/** The drawings on p's table, as "kind@x,y" in draw order. */
async function drawingsOf(p: Page): Promise<string[]> {
  const st = await tableOf(p);
  return (st?.drawings ?? []).map((d) => `${d.kind}@${d.points[0]?.join(",") ?? ""}`);
}

async function joinAs(browser: Browser, link: string, name: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 800 } })).newPage();
  page.on("pageerror", (err) => pageErrors.push(`${name}: ${err.message}`));
  await page.goto(server.url + link);
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.locator(".status")).toHaveText("Connected");
  return page;
}

async function at(p: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const pt = await p.evaluate(([x, y]) => window.chartroom?.toPage(x, y), [x, y] as const);
  if (!pt) throw new Error("no table handle");
  return pt;
}

async function tool(p: Page, name: string): Promise<void> {
  await p.getByRole("button", { name, exact: true }).click();
}

/** Drags from one table point to another with the current tool. */
async function drag(p: Page, from: [number, number], to: [number, number], wiggle = 0): Promise<void> {
  const a = await at(p, ...from);
  const b = await at(p, ...to);
  await p.mouse.move(a.x, a.y);
  await p.mouse.down();
  for (let i = 1; i <= 10; i++) {
    await p.mouse.move(a.x + ((b.x - a.x) * i) / 10, a.y + ((b.y - a.y) * i) / 10 + Math.sin(i) * wiggle);
  }
  await p.mouse.up();
}

async function click(p: Page, x: number, y: number): Promise<void> {
  const pt = await at(p, x, y);
  await p.mouse.click(pt.x, pt.y);
}

test("three players draw on one map, and it survives a restart", async ({ browser }) => {
  const res = await fetch(`${server.url}/api/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Battle plan" }),
  });
  const { link } = (await res.json()) as { link: string };
  const alice = await joinAs(browser, link, "Alice");
  const bob = await joinAs(browser, link, "Bob");
  const cara = await joinAs(browser, link, "Cara");
  const everyone = [alice, bob, cara];

  // Alice loads a map with a square grid.
  await alice.getByLabel("Map image").setInputFiles({ name: "map.png", mimeType: "image/png", buffer: Buffer.from(mapPNG, "base64") });
  await alice.getByLabel("Map width in inches").fill("40");
  await alice.getByLabel("Map height in inches").fill("30");
  await alice.getByLabel("Grid", { exact: true }).selectOption("square");
  await alice.getByRole("button", { name: "Load map" }).click();
  for (const p of everyone) await expect.poll(async () => (await tableOf(p))?.map?.width_in).toBe(40);
  await alice.getByRole("button", { name: "Fit" }).click();
  await bob.getByRole("button", { name: "Fit" }).click();
  await cara.getByRole("button", { name: "Fit" }).click();

  // Every tool, from all three seats.
  await tool(alice, "Pen");
  await drag(alice, [3, 3], [15, 9], 8);
  await tool(bob, "Line");
  await drag(bob, [3, 14], [15, 14]);
  await tool(bob, "Arrow");
  await drag(bob, [3, 18], [15, 24]);
  await tool(cara, "Box");
  await cara.getByLabel("Fill boxes and ovals").check();
  await drag(cara, [20, 3], [30, 10]);
  await tool(cara, "Oval");
  await drag(cara, [20, 14], [34, 22]);
  cara.on("dialog", (d) => void d.accept("Hold the ridge"));
  await tool(cara, "Text");
  await click(cara, 20, 25);

  const six = ["pen", "line", "arrow", "rect", "ellipse", "text"];
  for (const p of everyone) {
    await expect.poll(async () => (await tableOf(p))?.drawings.map((d) => d.kind)).toEqual(six);
  }
  const drawn = await drawingsOf(alice);
  const text = (await tableOf(cara))?.drawings.find((d) => d.kind === "text");
  expect(text?.text).toBe("Hold the ridge");
  expect((await tableOf(cara))?.drawings.find((d) => d.kind === "rect")?.fill).toMatch(/^#[0-9a-f]{6}$/);

  // Bob erases Alice's stroke. Alice can no longer undo it: undo only
  // touches your own actions, and she has none left.
  await tool(bob, "Erase");
  await click(bob, 9, 6);
  const afterErase = drawn.slice(1);
  for (const p of everyone) await expect.poll(() => drawingsOf(p)).toEqual(afterErase);
  await alice.keyboard.press("Control+z");
  await expect(alice.locator(".notice")).toContainText("no drawing to undo");

  // Cara undoes her text and redoes it; Bob undoes his erase.
  await cara.keyboard.press("Control+z");
  for (const p of everyone) await expect.poll(() => drawingsOf(p)).toEqual(afterErase.filter((d) => !d.startsWith("text")));
  await cara.getByRole("button", { name: "Redo" }).click();
  for (const p of everyone) await expect.poll(() => drawingsOf(p)).toEqual(afterErase);
  await bob.keyboard.press("Control+z");
  for (const p of everyone) await expect.poll(() => drawingsOf(p)).toEqual(drawn);

  const before = await tableOf(alice);
  for (const p of everyone) expect(await tableOf(p)).toEqual(before);

  // The server crashes and restarts with no snapshot: the drawings and
  // every seat's undo history are rebuilt from the log alone.
  await server.crash();
  await expect(alice.locator(".status")).toContainText("Reconnecting");
  await server.start();
  for (const p of everyone) {
    await expect(p.locator(".status")).toHaveText("Connected", { timeout: 15_000 });
    await expect.poll(() => tableOf(p)).toEqual(before);
  }

  // Undo still works after the restart, and still only for your own work:
  // Bob's next undo removes his arrow, Cara's removes her text.
  await bob.keyboard.press("Control+z");
  await cara.keyboard.press("Control+z");
  const left = drawn.filter((d) => !d.startsWith("arrow") && !d.startsWith("text"));
  for (const p of everyone) await expect.poll(() => drawingsOf(p)).toEqual(left);

  expect(pageErrors).toEqual([]);
});
