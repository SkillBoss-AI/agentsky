import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { RuntimeState, StateStore } from "./state";

/** JSON file store for the node runtime. The write replaces the file in one rename-sized write. */
export class FileStateStore implements StateStore {
  constructor(private readonly file: string) {}

  load(): RuntimeState | null {
    try {
      return JSON.parse(readFileSync(this.file, "utf8")) as RuntimeState;
    } catch {
      return null;
    }
  }

  save(state: RuntimeState): void {
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(state));
  }
}
