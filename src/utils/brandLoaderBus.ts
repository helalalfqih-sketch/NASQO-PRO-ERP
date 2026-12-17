type BrandLoaderEntry = {
  id: number;
  label: string;
};

type BrandLoaderListener = (activeLabel: string | null) => void;

let seq = 0;
let stack: BrandLoaderEntry[] = [];
const listeners = new Set<BrandLoaderListener>();

function getActiveLabel(): string | null {
  // Prefer the outermost (most specific) label when nested operations run,
  // avoiding visual flicker when a high-level action invokes lower-level DB helpers.
  return stack.length > 0 ? stack[0].label : null;
}

function notify() {
  const active = getActiveLabel();
  for (const listener of listeners) {
    listener(active);
  }
}

export function getActiveBrandLoaderLabel(): string | null {
  return getActiveLabel();
}

export function subscribeBrandLoader(listener: BrandLoaderListener): () => void {
  listeners.add(listener);
  listener(getActiveLabel());
  return () => {
    listeners.delete(listener);
  };
}

export interface BrandLoaderOptions {
  /** Retained for caller compatibility; V22.0 executes immediately with 0 ms artificial hold. */
  minDurationMs?: number;
  /** Retained for caller compatibility; V22.0 executes immediately with 0 ms artificial pre-delay. */
  preDelayMs?: number;
}

/**
 * Runs any async or sync operation while publishing its active label immediately.
 * V22.0 Zero-Overhead: executes task() immediately with zero artificial pre/post delays.
 * Supports nested/concurrent calls safely via reference-counted stacking.
 */
export async function runWithBrandLoader<T>(
  label: string,
  task: () => Promise<T> | T,
  _options?: BrandLoaderOptions,
): Promise<T> {
  const id = ++seq;
  stack = [...stack, { id, label }];
  notify();

  try {
    return await task();
  } finally {
    stack = stack.filter((item) => item.id !== id);
    notify();
  }
}
