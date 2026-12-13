// Shared by the end-to-end tests: a real chartroomd on its own port and
// data directory, and the page handle the tests read the table through.

import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";
import type { ChartroomHandle } from "../web/src/page";

// Playwright runs from web/.
export const binary = resolve(process.cwd(), "..", "bin", "chartroomd");

/** A chartroomd on its own port and data directory. */
export class Server {
  private proc: ChildProcess | null = null;
  constructor(
    readonly port: number,
    readonly dataDir: string,
  ) {}

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  async start(): Promise<void> {
    const proc = spawn(binary, ["-addr", `127.0.0.1:${this.port}`, "-data", this.dataDir], { stdio: "pipe" });
    proc.stderr?.on("data", (d) => console.log(`[chartroomd] ${d.toString().trimEnd()}`));
    this.proc = proc;
    for (let i = 0; i < 100; i++) {
      if (proc.exitCode !== null) throw new Error(`chartroomd exited with ${proc.exitCode}`);
      try {
        if ((await fetch(`${this.url}/healthz`)).ok) return;
      } catch {
        // not up yet
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("chartroomd did not start");
  }

  /** Kills the server without a clean shutdown, so it writes no snapshot. */
  async crash(): Promise<void> {
    const proc = this.proc;
    if (!proc || proc.exitCode !== null) return;
    const exited = new Promise((r) => proc.once("exit", r));
    proc.kill("SIGKILL");
    await exited;
    this.proc = null;
  }
}

export function freePort(): Promise<number> {
  return new Promise((ok) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      s.close(() => ok(typeof a === "object" && a ? a.port : 0));
    });
  });
}

declare global {
  interface Window {
    chartroom?: ChartroomHandle;
  }
}

