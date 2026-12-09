/**
 * storage.local or storage.session as the extension sees it, in memory, for tests. Values are
 * copied on the way in and out, as the browser does. Not shipped: nothing in entrypoints imports this.
 */
export function memoryArea(seed: Record<string, unknown> = {}) {
  const data = new Map(Object.entries(seed));
  let level: string | undefined;
  return {
    data,
    /** The access level last set, for storage.session. */
    level: () => level,
    async get(keys?: string | string[] | null) {
      const ks = keys == null ? [...data.keys()] : Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const k of ks) if (data.has(k)) out[k] = structuredClone(data.get(k));
      return out;
    },
    async set(items: Record<string, unknown>) {
      for (const [k, v] of Object.entries(items)) data.set(k, structuredClone(v));
    },
    async remove(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) data.delete(k);
    },
    async setAccessLevel(o: { accessLevel: string }) {
      level = o.accessLevel;
    },
  };
}
