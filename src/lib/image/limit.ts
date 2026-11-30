import { LIMITS } from "./config";

/** Minimal concurrency gate so bursts of transform requests cannot exhaust memory. */
let active = 0;
const queue: Array<() => void> = [];

export async function withJobSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= LIMITS.maxConcurrentJobs) {
    await new Promise<void>((resolve) => queue.push(resolve));
  }
  active++;
  try {
    return await fn();
  } finally {
    active--;
    queue.shift()?.();
  }
}
