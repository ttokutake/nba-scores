import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { credit, playerInfo, portrait } from "../src/commons.ts";

const portraitFile = (...args: Parameters<typeof playerInfo>) =>
  playerInfo(...args)?.files[0];
const file = "Sample Player 2026.jpg";
const claim = (value: string | { id: string }) => [
  { rank: "normal", mainsnak: { datavalue: { value } } },
];
const entity = {
  sitelinks: { enwiki: { title: "Sample Player" } },
  claims: {
    P31: claim({ id: "Q5" }),
    P106: claim({ id: "Q3665646" }),
    P3647: claim("123"),
    P18: claim(file),
  },
};
test("only a unique NBA identity with a matching Commons file", () => {
  assert.equal(portraitFile("Sample Player", { one: entity }), file);
  assert.equal(
    portraitFile("Sample Player", { one: entity, two: entity }),
    undefined,
  );
  assert.equal(portraitFile("Somebody Else", { one: entity }), undefined);
  for (const patch of [
    { P3647: [] },
    { P31: [] },
    { P106: [] },
    { P18: claim("Another person.jpg") },
  ]) {
    assert.equal(
      portraitFile("Sample Player", {
        one: { ...entity, claims: { ...entity.claims, ...patch } },
      }),
      undefined,
    );
  }
});
test("reject unsupported terms, misleading thumbnails and missing attribution", () => {
  const info = {
    thumburl:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Sample_Player_2026.jpg/250px-Sample_Player_2026.jpg",
    extmetadata: {
      Artist: { value: '<a href="//commons.wikimedia.org">Example</a>' },
      LicenseShortName: { value: "CC BY-SA 4.0" },
      LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0" },
    },
  };
  assert.equal(credit(file, info)?.author, "Example");
  assert.equal(credit("Other.jpg", info), undefined);
  assert.equal(
    credit(file, { ...info, thumburl: "https://example.invalid/" }),
    undefined,
  );
  for (const key of [
    "Artist",
    "Restrictions",
    "Attribution",
    "LicenseShortName",
    "LicenseUrl",
  ])
    assert.equal(
      credit(file, {
        ...info,
        extmetadata: {
          ...info.extmetadata,
          [key]: { value: key === "Artist" ? "" : "unknown" },
        },
      }),
      undefined,
    );
});

test("a player's draft selection is independent of a usable photo and of the rights destination", () => {
  const lookup = (id: string, name: string, nba: string) =>
    playerInfo(name, {
      [id]: {
        sitelinks: { enwiki: { title: name } },
        claims: { ...entity.claims, P3647: claim(nba), P18: [] },
      },
    });
  for (const [id, name, nba, year, round, pick, team] of [
    ["Q32860369", "Shai Gilgeous-Alexander", "1628983", 2018, 1, 11, "CHA"],
    ["Q133066148", "Bennett Stirtz", "1642892", 2026, 1, 16, "MEM"],
    ["Q106818127", "Jamir Watkins", "1642364", 2025, 2, 43, "UTA"],
    ["Q100957464", "Jalen Williams", "1631114", 2022, 1, 12, "OKC"],
  ] as const) {
    const info = lookup(id, name, nba);
    assert.equal(info?.files[0], undefined);
    assert.ok(info?.draft?.revision);
    const { revision: _, ...selection } = info.draft;
    assert.deepEqual(selection, { year, round, pick, team });
  }
  assert.equal(lookup("Q27662581", "Alex Caruso", "1627936")?.draft, undefined);
  assert.equal(lookup("Q999999999", "Unknown Player", "100")?.draft, undefined);
  assert.equal(
    playerInfo("Sample Player", {
      Q32860369: {
        ...entity,
        claims: { ...entity.claims, P3647: [...claim("1"), ...claim("2")] },
      },
    })?.draft,
    undefined,
  );
});

test("a qualified article must match the actual player, name, and exact birth date", () => {
  const jaylin = {
    sitelinks: { enwiki: { title: "Jaylin Williams (basketball, born 2002)" } },
    claims: {
      ...entity.claims,
      P3647: claim("1631119"),
      P569: [
        {
          rank: "normal",
          mainsnak: {
            datavalue: {
              value: { precision: 11, time: "+2002-06-29T00:00:00Z" },
            },
          },
        },
      ],
    },
  };
  const lookup = (birthDate?: string, id = "Q112687854") =>
    playerInfo("Jaylin Williams", { [id]: jaylin }, birthDate)?.draft;
  const selection = lookup("2002-06-29");
  assert.deepEqual(
    [selection?.year, selection?.round, selection?.pick, selection?.team],
    [2022, 2, 34, "OKC"],
  );
  assert.equal(lookup(), undefined);
  assert.equal(lookup("2002-06-28"), undefined);
  assert.equal(lookup("2002-06-29", "Q100957464"), undefined);
  assert.equal(
    playerInfo("Jalen Williams", { Q112687854: jaylin }, "2002-06-29"),
    undefined,
  );
});

test("draft birth-date checks do not change which portraits are requested", () => {
  const info = playerInfo(
    "Sample Player",
    {
      Q32860369: {
        ...entity,
        claims: {
          ...entity.claims,
          P569: [
            {
              rank: "normal",
              mainsnak: {
                datavalue: {
                  value: { precision: 11, time: "+2000-01-01T00:00:00Z" },
                },
              },
            },
          ],
        },
      },
    },
    "1999-01-01",
  );
  assert.equal(info?.files[0], file);
  assert.equal(info?.draft, undefined);
});

test("only query eligible P18 files in rank order, once and at most three", () => {
  const claims = [
    ...claim("2026 Sample Player.jpg"),
    ...claim("Other Player.jpg"),
    ...claim("Sample Player inactive.jpg").map((c) => ({
      ...c,
      rank: "deprecated",
    })),
    ...claim(file),
    ...claim(file),
    ...claim("Sample Player 2018.jpg").map((c) => ({
      ...c,
      rank: "preferred",
    })),
    ...claim("Sample Player 2022.jpg"),
    ...claim("Sample Player 2023.jpg"),
  ];
  assert.deepEqual(
    playerInfo("Sample Player", {
      Q1: { ...entity, claims: { ...entity.claims, P18: claims } },
    })?.files,
    ["Sample Player 2018.jpg", file, "Sample Player 2022.jpg"],
  );
});

test("batched photo selection honors capture date, rank and reuse conditions independently of upload order", async () => {
  const older = "Sample Player 2018.jpg";
  const newer = "Sample Player 2022.jpg";
  function page(name: string, day: string, limits: string) {
    const key = name.replaceAll(" ", "_");
    return {
      title: `File:${name}`,
      imageinfo: [
        {
          thumburl: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/${key}/250px-${key}`,
          timestamp: name === older ? "2025-01-01" : "2023-01-01",
          extmetadata: {
            Artist: { value: "Example" },
            LicenseShortName: { value: "CC BY-SA 4.0" },
            LicenseUrl: {
              value: "https://creativecommons.org/licenses/by-sa/4.0/",
            },
            Restrictions: { value: limits },
            DateTimeOriginal: { value: day },
          },
        },
      ],
    };
  }
  for (const [base, alternate, restriction, expected] of [
    ["2018-12-31", "2022-01-11 23:00:00", "", newer],
    ["2018-12-31", "2022-01-11", "personality", older],
    ["", "2022-01-11", "", older],
    ["2018-12-31", "", "", older],
    ["2018-12-31", "2018-12-31", "", older],
    ["2018-12-31", "2022-02-30", "", older],
    ["2018-12-31", "2099-01-01", "", older],
  ]) {
    const fetch = vi.fn(async (url: URL) => {
      assert.equal(
        url.searchParams.get("titles"),
        `File:${older}|File:${newer}`,
      );
      return Response.json({
        query: {
          pages: [page(newer, alternate, restriction), page(older, base, "")],
        },
      });
    });
    vi.stubGlobal("fetch", fetch);
    try {
      const photo = await portrait(
        [older, newer],
        new AbortController().signal,
      );
      assert.equal(fetch.mock.calls.length, 1);
      assert.ok(photo?.source.endsWith(expected.replaceAll(" ", "_")));
    } finally {
      vi.unstubAllGlobals();
    }
  }
});

test("a birth-qualified career entry works independently of draft and photo, and fails closed", () => {
  const match = (date: string) =>
    playerInfo(
      "Brandon Williams",
      {
        Q100987066: {
          sitelinks: {
            enwiki: { title: "Brandon Williams (basketball, born 1999)" },
          },
          claims: {
            ...entity.claims,
            P18: [],
            P569: [
              {
                rank: "normal",
                mainsnak: {
                  datavalue: {
                    value: { precision: 11, time: "+1999-11-22T00:00:00Z" },
                  },
                },
              },
            ],
          },
        },
      },
      date,
    );
  assert.deepEqual(match("1999-11-22"), {
    birthMatched: true,
    person: { qid: "Q100987066", nba: "123" },
    draft: undefined,
    files: [],
  });
  assert.equal(match("1999-11-23")?.person, undefined);
  assert.equal(match("1998-11-22")?.person, undefined);
});

test("shared media reuses only checked projections until the shortest HTTP or profile deadline", async () => {
  const { Portraits } = await import("../server/portraits.ts");
  const store = new Portraits();
  const p = {
    id: 7,
    name: "Sample Player",
    birthDate: null,
  } as import("../src/model.ts").Profile;
  const start = Date.now(),
    expires = start + 60000;
  let count = 0;
  let policy = "public, max-age=120, s-maxage=10";
  const send: typeof fetch = async (input, init) => {
    count++;
    assert.equal(init?.redirect, "manual");
    assert.equal(new Headers(init?.headers).has("X-Api-Key"), false);
    const url = new URL(String(input));
    assert.equal(url.pathname, "/w/api.php");
    assert.equal(url.searchParams.get("maxlag"), "5");
    assert.equal(
      url.hostname,
      count % 2 ? "www.wikidata.org" : "commons.wikimedia.org",
    );
    return Response.json(
      count % 2
        ? { entities: { Q1: entity } }
        : { query: { pages: [{ title: `File:${file}`, missing: true }] } },
      {
        headers: {
          "Cache-Control": policy,
          Age: "2",
          Expires: new Date(start + 45000).toUTCString(),
        },
      },
    );
  };
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(start);
    const read = () => store.get(p, expires, send);
    const [a, b] = await Promise.all([read(), read()]);
    assert.equal(a, b);
    assert.equal(a?.expires, start + 8000);
    assert.equal(await read(), a);
    assert.deepEqual(JSON.parse(JSON.stringify(a?.data)), {
      person: { qid: "Q1", nba: "123" },
    });
    assert.equal(count, 2);
    vi.setSystemTime(start + 8001);
    policy = "public,max-age=60";
    assert.equal(
      (await read())?.expires,
      Math.floor((start + 45000) / 1000) * 1000,
    );
    assert.equal(count, 4);
    vi.setSystemTime(expires);
    assert.equal(await read(), undefined);
    assert.equal(count, 4);
  } finally {
    vi.useRealTimers();
  }
});
test("metadata failures never follow redirects or cache private data and back off across players", async () => {
  const { Portraits } = await import("../server/portraits.ts");
  const p = {
    name: "Sample Player",
    birthDate: null,
  } as import("../src/model.ts").Profile;
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    for (const status of [429, 503, 302, 200]) {
      const store = new Portraits(),
        start = Date.now();
      let count = 0;
      const send = async () => {
        count++;
        return Response.json(
          {
            entities: {
              Q1: { ...entity, claims: { ...entity.claims, P18: [] } },
            },
          },
          {
            status,
            headers: {
              "Cache-Control": "private, no-store",
              "Retry-After": "120",
            },
          },
        );
      };
      const first = await store.get(p, start + 300000, send);
      assert.equal(first?.expires ?? 0, 0);
      if (status === 429 || status === 503) {
        vi.setSystemTime(start + 119000);
        assert.equal(
          await store.get({ ...p }, start + 300000, send),
          undefined,
        );
        assert.equal(count, 1);
      }
      vi.setSystemTime(start + 120001);
      await store.get(p, start + 300000, send);
      assert.equal(count, 2);
    }
  } finally {
    vi.useRealTimers();
  }
});

test("a withdrawn credit cannot survive expiry or a change of profile", async () => {
  const { Portraits } = await import("../server/portraits.ts");
  const p = {
    name: "Sample Player",
    birthDate: null,
  } as import("../src/model.ts").Profile;
  const s = new Portraits();
  let allowed = true;
  const send: typeof fetch = async (url) => {
    const key = file.replaceAll(" ", "_");
    const record = {
      thumburl: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/${key}/250px-${key}`,
      extmetadata: {
        Artist: { value: "Example" },
        LicenseShortName: { value: "CC BY-SA 4.0" },
        LicenseUrl: {
          value: "https://creativecommons.org/licenses/by-sa/4.0/",
        },
        Restrictions: { value: allowed ? "" : "other" },
      },
    };
    return Response.json(
      new URL(String(url)).origin === "https://www.wikidata.org"
        ? { entities: { Q1: entity } }
        : {
            query: { pages: [{ title: `File:${file}`, imageinfo: [record] }] },
          },
      { headers: { "Cache-Control": "public, max-age=1" } },
    );
  };
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const start = Date.now();
    assert.equal(
      (await s.get(p, start + 60000, send))?.data.photo?.author,
      "Example",
    );
    allowed = false;
    assert.equal(
      (await s.get({ ...p }, start + 60000, send))?.data.photo,
      undefined,
    );
    vi.setSystemTime(start + 1001);
    assert.equal((await s.get(p, start + 60000, send))?.data.photo, undefined);
  } finally {
    vi.useRealTimers();
  }
});

test("Commons timeout and HTTP-date 429 keep identity but never cache a negative result", async () => {
  const { Portraits } = await import("../server/portraits.ts");
  const p = {
    name: "Sample Player",
    birthDate: null,
  } as import("../src/model.ts").Profile;
  const start = Date.parse("2026-12-28T00:00:00Z");
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    for (const failure of ["timeout", "incomplete", "429"]) {
      vi.setSystemTime(start);
      const store = new Portraits();
      let calls = 0;
      const send: typeof fetch = async (input, init) => {
        calls++;
        assert.equal(
          new Headers(init?.headers).get("User-Agent"),
          "NBA-Scores/1.0 (https://github.com/ttokutake/nba-scores)",
        );
        const headers = { "Cache-Control": "public, max-age=600" };
        if (new URL(String(input)).hostname === "www.wikidata.org")
          return Response.json({ entities: { Q1: entity } }, { headers });
        if (calls === 2) {
          if (failure === "incomplete") return Response.json({}, { headers });
          if (failure === "timeout")
            throw new DOMException("timeout", "TimeoutError");
          return new Response(null, {
            status: 429,
            headers: { "Retry-After": new Date(start + 90000).toUTCString() },
          });
        }
        return Response.json(
          { query: { pages: [{ title: `File:${file}`, missing: true }] } },
          { headers },
        );
      };
      const get = () => store.get(p, start + 1200000, send);
      const partial = await get();
      assert.equal(partial?.data.person?.qid, "Q1");
      assert.equal(partial?.data.photo, null);
      assert.equal(partial?.expires, 0);
      if (failure === "429") {
        vi.setSystemTime(start + 89999);
        assert.equal(await get(), undefined);
        assert.equal(calls, 2);
      }
      vi.setSystemTime(start + 90000);
      const absent = await get();
      assert.equal(absent?.data.photo, undefined);
      assert.equal(absent?.expires, start + 690000);
      assert.equal(await get(), absent);
      assert.equal(calls, 4);
    }
  } finally {
    vi.useRealTimers();
  }
});
