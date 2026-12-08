// Safe localStorage wrapper with in-memory fallback for private mode, blocked cookies, or in-app webviews.

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function createSafeStorage(backend?: StorageLike | null) {
  const memory = new Map<string, string>();
  const resolveBackend = (): StorageLike | null => {
    if (backend !== undefined) return backend;
    try {
      return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
      return null;
    }
  };

  return {
    get(key: string): string | null {
      try {
        const store = resolveBackend();
        if (store) return store.getItem(key);
      } catch {
        // Fall back to ephemeral in-memory map
      }
      return memory.get(key) ?? null;
    },
    set(key: string, value: string): void {
      memory.set(key, value);
      try {
        const store = resolveBackend();
        if (store) store.setItem(key, value);
      } catch {
        // Storage unavailable or quota exceeded — in-memory value kept
      }
    },
  };
}

export const safeStorage = createSafeStorage();
