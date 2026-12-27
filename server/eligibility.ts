import { digest, nameDigest } from "../src/identity.ts";

const storageKey = "player-access:v1";
const lifetime = 86400_000;
const limit = 1200;
type Grant = [string, number];
export type AccessStore = {
  get(key: typeof storageKey): Promise<Grant[] | undefined>;
  put(key: typeof storageKey, rows: Grant[]): Promise<void>;
};
type Entry = { id?: number; expires: number; persist: boolean };

// This is an allowlist, not a bearer token. Entries can only come from NBA
// records. A digest supplied for one player cannot authorize a different ID.
export class PlayerAccess {
  private entries = new Map<string, Entry>();
  private store?: AccessStore;
  private ready?: Promise<void>;
  constructor(store?: AccessStore) {
    this.store = store;
  }
  private async load() {
    if (!this.store) return;
    const rows = await this.store.get(storageKey);
    const now = Date.now();
    if (!Array.isArray(rows) || rows.length > limit) return;
    for (const [hash, expires] of rows) {
      if (
        /^[a-f0-9]{64}$/.test(hash) &&
        Number.isSafeInteger(expires) &&
        expires > now &&
        expires <= now + lifetime
      )
        this.entries.set(hash, { expires, persist: true });
    }
  }
  private restore() {
    this.ready ??= this.load().catch(() => {
      this.store = undefined;
      this.entries.clear();
    });
    return this.ready;
  }
  async allows(id: number, name: string | null) {
    // Old open tabs can only use IDs seen in this process, as before.
    if (name === null)
      return [...this.entries.values()].some(
        (v) => v.id === id && v.expires > Date.now(),
      );
    if (!/^[a-f0-9]{64}$/.test(name)) return false;
    await this.restore();
    return (
      (this.entries.get(await digest(`${id}:${name}`))?.expires ?? 0) >
      Date.now()
    );
  }
  async record(rows: { id: number | null; name: string }[], retention: number) {
    const hashes = await Promise.all(
      rows.flatMap(({ id, name }) =>
        id && name.trim()
          ? [
              nameDigest(name).then(async (token) => ({
                id,
                hash: await digest(`${id}:${token}`),
              })),
            ]
          : [],
      ),
    );
    if (!hashes.length) return;
    await this.restore();
    const now = Date.now();
    for (const [hash, v] of this.entries)
      if (v.expires <= now) this.entries.delete(hash);
    const persist = retention > 0;
    const expires = now + (persist ? Math.min(lifetime, retention) : lifetime);
    for (const { id, hash } of hashes) {
      this.entries.delete(hash);
      this.entries.set(hash, { id, expires, persist });
      if (this.entries.size > limit)
        this.entries.delete(this.entries.keys().next().value ?? "");
    }
    if (this.store) {
      const rows: Grant[] = [];
      for (const [hash, v] of this.entries)
        if (v.persist) rows.push([hash, v.expires]);
      await this.store.put(storageKey, rows).catch(() => {
        this.store = undefined;
      });
    }
  }
}
