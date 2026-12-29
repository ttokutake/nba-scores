import { portrait, wikiPlayer } from "../src/commons.ts";
import type { Profile } from "../src/model.ts";

import { verifiedPlayIns } from "./play-in.ts";

type Metadata = {
  expires: number;
  data: {
    person?: { qid: string; nba: string };
    playIn?: ReturnType<typeof verifiedPlayIns>;
    photo?: Awaited<ReturnType<typeof portrait>> | null;
  };
};
function deadline(h: Headers, start: number) {
  const policy = h.get("Cache-Control") ?? "";
  if (/no-store|no-cache|private/i.test(policy) || h.get("Vary")?.includes("*"))
    return 0;
  const limits = policy.split(",").flatMap((part) => {
    if (!/^\s*(?:s-maxage|max-age)\b/i.test(part)) return [];
    return [Number(part.match(/=\s*"?(\d+)"?\s*$/)?.[1])];
  });
  const expires = h.get("Expires");
  if (!expires && !limits.length) return 0;
  const age = Math.max(
    0,
    Number(h.get("Age")),
    (start - (Date.parse(h.get("Date") ?? "") || start)) / 1000,
  );
  const until = Math.min(
    start + 3600000,
    start + 1000 * (Math.min(...limits) - age),
    expires ? Date.parse(expires) : Infinity,
  );
  return Number.isFinite(until) ? until : 0;
}

// Lifetime and cardinality are bounded by the gateway's 64 in-memory entries.
// No source bodies, filenames list, birth dates or image bytes in this cache.
export class Portraits {
  private values = new WeakMap<Profile, Metadata>();
  private pending = new WeakMap<Profile, Promise<Metadata | undefined>>();
  private retry = new WeakMap<Profile, number>();
  private paused = 0;
  private active = 0;
  get(profile: Profile, expires: number, send: typeof fetch) {
    const now = Date.now();
    const hit = this.values.get(profile);
    if (hit && hit.expires > now) return hit;
    this.values.delete(profile);
    const work = this.pending.get(profile);
    if (work) return work;
    if (
      now < this.paused ||
      now < (this.retry.get(profile) ?? 0) ||
      this.active >= 2 ||
      expires <= now
    )
      return;
    this.active++;
    const task = this.load(profile, expires, send)
      .catch(() => undefined)
      .then((result) => {
        if (result && result.expires > Date.now())
          this.values.set(profile, result);
        else if (!result) this.retry.set(profile, Date.now() + 30000);
        return result;
      })
      .finally(() => {
        this.active--;
        this.pending.delete(profile);
      });
    this.pending.set(profile, task);
    return task;
  }
  private async load(profile: Profile, expires: number, send: typeof fetch) {
    const signal = AbortSignal.timeout(7000);
    const query = async (url: URL) => {
      const start = Date.now();
      if (start < this.paused) throw Error("paused");
      url.searchParams.delete("origin");
      url.searchParams.set("maxlag", "5");
      const response = await send(url, {
        redirect: "manual",
        signal,
        headers: {
          "User-Agent":
            "NBA-Scores/1.0 (https://github.com/ttokutake/nba-scores)",
        },
      });
      const wait = response.headers.get("Retry-After") ?? "";
      const pause = () => {
        const now = Date.now();
        this.paused = Math.max(
          this.paused,
          now + 60000,
          (/^\d+$/.test(wait) ? now + Number(wait) * 1000 : Date.parse(wait)) ||
            0,
        );
      };
      if (response.status === 429 || response.status === 503) pause();
      if (!response.ok || !response.body) throw Error("unavailable");
      expires = Math.min(expires, deadline(response.headers, start));
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let bytes = 0,
        body = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 512 * 1024) {
          await reader.cancel();
          throw Error("oversized");
        }
        body += decoder.decode(value, { stream: true });
      }
      const data = JSON.parse(body + decoder.decode());
      if (data.error?.code === "maxlag") pause();
      if (data.error) throw Error("api");
      return data;
    };
    const info = await wikiPlayer(
      profile.name,
      signal,
      profile.birthDate,
      query,
    );
    if (!info) return;
    const photo = info.files.length
      ? await portrait(info.files, signal, query).catch(() => {
          expires = 0;
          // Preserve identity. Omission means a completed lookup with no usable photo.
          return null;
        })
      : undefined;
    const playIn =
      info.person && info.birthMatched
        ? verifiedPlayIns(profile, info.person)
        : undefined;
    return { expires, data: { person: info.person, photo, playIn } };
  }
}
