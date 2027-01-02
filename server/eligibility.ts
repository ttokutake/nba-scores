import { digest, nameDigest } from "../src/identity.ts";

const storageKey = "player-access:v1";
const lifetime = 86400_000;
const limit = 1200;
type Grant = [string, number];
export type AccessStore = {
  get(key: typeof storageKey): Promise<Grant[] | undefined>;
  put(key: typeof storageKey, rows: Grant[]): Promise<void>;
};
type Entry = { until: number; storedUntil: number };

// NBA の記録だけを登録できる許可リストで、Bearer トークンとしては使えない。
// ある選手のダイジェストで別の選手 ID の照会は許可しない。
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
        this.entries.set(hash, { until: expires, storedUntil: expires });
    }
  }
  private restore() {
    this.ready ??= this.load().catch(() => {
      this.store = undefined;
      this.entries.clear();
    });
    return this.ready;
  }
  async allows(id: number, name: string) {
    if (!/^[a-f0-9]{64}$/.test(name)) return false;
    await this.restore();
    const entry = this.entries.get(await digest(`${id}:${name}`));
    return !!entry && entry.until > Date.now();
  }
  async record(rows: { id: number | null; name: string }[], retention: number) {
    const hashes = await Promise.all(
      rows.flatMap(({ id, name }) =>
        id && name.trim()
          ? [nameDigest(name).then((token) => digest(`${id}:${token}`))]
          : [],
      ),
    );
    if (!hashes.length) return;
    await this.restore();
    const now = Date.now();
    for (const [hash, v] of this.entries)
      if (v.until <= now) this.entries.delete(hash);
    const persist = retention > 0;
    const expires = now + (persist ? Math.min(lifetime, retention) : lifetime);
    for (const hash of hashes) {
      // 成績と名簿の有効な照合を併用する。保存禁止の応答で保存期限は延ばさない。
      const old = this.entries.get(hash);
      this.entries.delete(hash);
      this.entries.set(hash, {
        until: Math.max(old?.until ?? 0, expires),
        storedUntil: Math.max(old?.storedUntil ?? 0, persist ? expires : 0),
      });
      if (this.entries.size > limit)
        this.entries.delete(this.entries.keys().next().value ?? "");
    }
    if (this.store) {
      const rows: Grant[] = [];
      for (const [hash, v] of this.entries)
        if (v.storedUntil > now) rows.push([hash, v.storedUntil]);
      await this.store.put(storageKey, rows).catch(() => {
        this.store = undefined;
      });
    }
  }
}
