const storage = new Map<string, string>();
export default {
  getItem: async (k: string) => storage.get(k) ?? null,
  setItem: async (k: string, v: string) => { storage.set(k, v); },
};
