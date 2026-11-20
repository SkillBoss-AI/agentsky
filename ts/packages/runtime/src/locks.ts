/** Runs work for one key one at a time, in the order it was asked. */
export class KeyedQueue {
  private tails = new Map<string, Promise<unknown>>();
  private depth = new Map<string, number>();

  pending(key: string): number {
    return this.depth.get(key) ?? 0;
  }

  run<T>(key: string, limit: number, fn: () => Promise<T>): Promise<T> {
    const waiting = this.depth.get(key) ?? 0;
    if (waiting >= limit) return Promise.reject(new Error("agent_busy"));
    this.depth.set(key, waiting + 1);
    const previous = this.tails.get(key) ?? Promise.resolve();
    const job = previous.catch(() => undefined).then(fn);
    this.tails.set(key, job);
    const finish = () => {
      const left = (this.depth.get(key) ?? 1) - 1;
      if (left <= 0) this.depth.delete(key);
      else this.depth.set(key, left);
    };
    return job.then(
      (value) => { finish(); return value; },
      (error: unknown) => { finish(); throw error; },
    );
  }
}

/** A fixed number of holders across every key. */
export class Semaphore {
  private active = 0;
  private waiters: Array<() => void> = [];

  constructor(private readonly size: number) {}

  acquire(): Promise<void> {
    if (this.active < this.size) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.waiters.push(() => { this.active += 1; resolve(); });
    });
  }

  release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.waiters.shift();
    if (next) next();
  }

  get inUse(): number {
    return this.active;
  }
}
