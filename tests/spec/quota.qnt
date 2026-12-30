// One shared pool. A request consumes a ticket BEFORE I/O; no refund on failure.
// A 429 from an already charged request may arrive late or out of order.
// t=0 is the last second of Feb 28 (two days left) or Feb 29 (one day left).
module quota {
  type Tickets = { day: int, month: int, extra: int, roster: int, paced: int }
  var days: int
  var left: Tickets
  var now: int
  var until: int
  var attempts: int
  var event: { kind: str, before: Tickets, previous: int, sent: bool }

  // Independently specified boundary examples, expressed in REMAINING calls.
  pure def initial(s: str): Tickets =
    if (s == "pace") {day:851, month:102, extra:1, roster:1, paced:1}
    else if (s == "daily") {day:1, month:4800, extra:80, roster:30, paced:4800}
    else if (s == "monthly") {day:940, month:1, extra:80, roster:30, paced:1}
    else {day:872, month:5800, extra:2, roster:1, paced:5800}

  action start(s: str): bool = all {
    days' = if (s == "pace") 2 else 1,
    left' = initial(s), now' = 0, until' = 0, attempts' = 0,
    event' = {kind:"start", before:initial(s), previous:0, sent:false},
  }
  action init = {
    nondet s = Set("pace", "daily", "monthly", "subsets").oneOf()
    start(s)
  }

  action apply(k: str, t: int): bool = {
    val midnight = now == 0 and t > 0
    val balance = if (days == 1) 6800 else left.month
    val fresh = {day:950, month:balance, extra:80, roster:30,
                 paced: if (days == 1) 219 else balance}
    val b = if (midnight) fresh else left
    val delay = if (k == "long") 3 else if (k == "short") 1 else 0
    val extra = k == "extra" or k == "roster"
    val send = delay == 0 and t >= until and b.day > 0 and b.paced > 0 and
      (not(extra) or b.extra > 0) and (k != "roster" or b.roster > 0)
    all {
      t >= now, attempts < 3 or not(send),
      now' = t, days' = days,
      attempts' = if (send) attempts + 1 else attempts,
      event' = {kind:k, before:b, previous:until, sent:send},
      until' = if (delay > 0 and t + delay > until) t + delay else until,
      left' = if (send) {day:b.day-1, month:b.month-1, paced:b.paced-1,
                extra:if (extra) b.extra-1 else b.extra,
                roster:if (k == "roster") b.roster-1 else b.roster} else b,
    }
  }
  // All orders through at most three new reservations; denied attempts and
  // late 429s may repeat. Equal timestamps model serialized contenders.
  action step = {
    nondet op = Set("basic","extra","roster","long","short").oneOf()
    nondet t = now.to(3).oneOf()
    apply(op,t)
  }

  // Afford the same number of calls on every remaining calendar day.
  val remaining = if (now == 0) days else if (days == 1) 31 else 1
  val limits = {
    val b = event.before
    val k = event.kind
    // Buying one more ticket must leave enough to repeat today's spend
    // on every later day. No division and no reference to the paced field.
    val affordable = b.day > 0 and (951-b.day) * (remaining-1) < b.month and
      (k == "basic" or (b.extra > 0 and
        (k == "extra" or (k == "roster" and b.roster > 0))))
    event.sent == (affordable and now >= event.previous)
  }
  val conservation = {
    val b = event.before
    if (not(event.sent)) left == b
    else left.month+1 == b.month and left.day+1 == b.day and
      left.extra + (if (event.kind == "basic") 0 else 1) == b.extra and
      left.roster + (if (event.kind == "roster") 1 else 0) == b.roster
  }
  val cooldown = until >= event.previous and
    (event.sent implies now >= until) and
    (event.kind == "long" implies until >= now+3) and
    (event.kind == "short" implies until >= now+1)

  run pacingTest = start("pace").then(apply("basic",0)).then(apply("basic",0))
    .expect(not(event.sent)).then(apply("roster",1)).expect(event.sent)
  run subsetsTest = start("subsets").then(apply("roster",0)).then(apply("roster",0))
    .expect(not(event.sent)).then(apply("extra",0)).then(apply("extra",0))
    .expect(not(event.sent)).then(apply("basic",0)).expect(event.sent)
  run pauseTest = start("monthly").then(apply("basic",0)).then(apply("basic",0))
    .expect(not(event.sent)).then(apply("long",0)).then(apply("short",0))
    .then(apply("basic",1)).expect(not(event.sent)).then(apply("basic",3))
    .expect(event.sent and left.month == 6799)
  run dailyTest = start("daily").then(apply("basic",0)).then(apply("basic",0))
    .expect(not(event.sent)).then(apply("basic",1)).expect(event.sent)
}
