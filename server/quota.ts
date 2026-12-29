export type Budget = {
  date: string;
  day: number;
  month: number;
  until: number;
  extra?: number;
  rosters?: number;
};
const dailyLimit = 950,
  monthlyLimit = 6800,
  extraLimit = 80,
  rosterLimit = 30;

const storageKey = "quota";
export type QuotaStore = {
  get(key: typeof storageKey): Promise<Budget | undefined>;
  put(key: typeof storageKey, value: Budget): Promise<void>;
};
type Reservation = { extra: boolean; roster?: number };
type Change = Reservation | { pauseUntil: number };
type Decision = { retry: number; save?: Budget };

// Never reset a damaged record to an unused allowance.
function validate(value: Budget) {
  const counts = [value?.day, value?.month, value?.until];
  if (value?.extra !== undefined) counts.push(value.extra);
  if (value?.rosters !== undefined) counts.push(value.rosters);
  if (
    typeof value?.date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value.date) ||
    new Date(value.date).toISOString().slice(0, 10) !== value.date ||
    counts.some((n) => !Number.isSafeInteger(n) || n < 0)
  )
    throw Error("Invalid SportAPI budget");
}

function retryDeadline(header: string | null, now: number) {
  const value = header?.trim() ?? "";
  const deadline = /^\d+$/.test(value)
    ? now + Number(value) * 1000
    : Date.parse(value);
  return Number.isSafeInteger(deadline) && deadline > now
    ? deadline
    : now + 60000;
}

// Pure UTC budget transition. A denied reservation must not write to storage.
function decide(
  old: Budget | undefined,
  target: Change,
  now: number,
): Decision {
  const clock = new Date(now);
  const date = clock.toISOString().slice(0, 10);
  if (old !== undefined) validate(old);
  const budget = {
    date,
    day: old?.date === date ? old.day : 0,
    rosters: old?.date === date ? (old.rosters ?? 0) : 0,
    extra: old?.date === date ? (old.extra ?? 0) : 0,
    month: old?.date.slice(0, 7) === date.slice(0, 7) ? old.month : 0,
    until: old?.until ?? 0,
  };
  if ("pauseUntil" in target) {
    budget.until = Math.max(budget.until, target.pauseUntil);
  } else {
    if (budget.until > now)
      return { retry: Math.ceil((budget.until - now) / 1000) };
    // Divide the balance at UTC midnight over the remaining calendar days.
    const start = Date.parse(date);
    const nextMonth = Date.UTC(
      clock.getUTCFullYear(),
      clock.getUTCMonth() + 1,
      1,
    );
    const days = (nextMonth - start) / 86400000;
    const allowance = Math.floor(
      (monthlyLimit - budget.month + budget.day) / days,
    );
    if (
      budget.month >= monthlyLimit ||
      budget.day >= Math.min(dailyLimit, allowance) ||
      (target.extra && budget.extra >= extraLimit) ||
      (target.roster && budget.rosters >= rosterLimit)
    ) {
      const reset = budget.month >= monthlyLimit ? nextMonth : start + 86400000;
      return { retry: Math.ceil((reset - now) / 1000) };
    }
    if (target.extra) budget.extra++;
    if (target.roster) budget.rosters++;
    budget.day++;
    budget.month++;
  }
  return {
    save: budget,
    retry: Math.max(0, Math.ceil((budget.until - now) / 1000)),
  };
}

// One queue per Scores instance. Only the read/check/write is serialized.
export class Quota {
  private storage: QuotaStore;
  private lock = Promise.resolve();
  constructor(storage: QuotaStore) {
    this.storage = storage;
  }
  reserve(target: Reservation) {
    return this.update(target);
  }
  pause(retryAfter: string | null) {
    return this.update({ pauseUntil: retryDeadline(retryAfter, Date.now()) });
  }
  private update(target: Change) {
    const task = this.lock.then(async () => {
      const old = await this.storage.get(storageKey);
      const { retry, save } = decide(old, target, Date.now());
      if (save) await this.storage.put(storageKey, save);
      return retry;
    });
    this.lock = task.then(
      () => {},
      () => {},
    );
    return task;
  }
}
