// Test-only DO. Vite bundles this entry in memory, never into the public Worker.
import { Gateway } from "../../server/api.ts";
import { type Budget, Quota, type QuotaStore } from "../../server/quota.ts";
import { japan } from "../../src/model.ts";

export class Ledger {
  private store: QuotaStore;
  constructor(state: { storage: QuotaStore }) {
    this.store = state.storage;
  }

  async fetch(req: Request) {
    const { initial, steps, base, race } = (await req.json()) as {
      initial: Budget;
      base: number;
      steps: { now: number; event: { kind: string } }[];
      race: boolean;
    };
    const clock = Date.now;
    try {
      await this.store.put("quota", initial);
      const quota = new Quota(this.store);
      const result = [];
      for (const {
        now,
        event: { kind },
      } of steps) {
        Date.now = () => base + now * 1000;
        const retry =
          kind === "long" || kind === "short"
            ? await quota.pause(
                kind === "long"
                  ? new Date(base + (now + 3) * 1000).toUTCString()
                  : "1",
              )
            : await quota.reserve({
                extra: kind !== "basic",
                roster: kind === "roster" ? 15 : undefined,
              });
        result.push({ retry, saved: await this.store.get("quota") });
      }
      if (!race) return Response.json(result);

      // Only one ticket left. Two identical cache misses and one competing key.
      Date.now = () => base;
      const charged: (Budget | undefined)[] = [];
      const gateway = new Gateway(this.store, async () => {
        charged.push(await this.store.get("quota"));
        return new Response(null, { status: 500 });
      });
      const get = (path: string) =>
        gateway.handle(new Request(`https://test.invalid/api/${path}`), "fake");
      const responses = await Promise.all([
        get("standings"),
        get("standings"),
        get(`games/${japan().slice(0, 10)}`),
      ]);
      return Response.json({
        statuses: responses.map((r) => r.status),
        charged,
        saved: await this.store.get("quota"),
      });
    } finally {
      Date.now = clock;
    }
  }
}
