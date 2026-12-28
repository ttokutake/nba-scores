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
    person: { qid: "Q100987066", nba: "123" },
    draft: undefined,
    files: [],
  });
  assert.equal(match("1999-11-23")?.person, undefined);
  assert.equal(match("1998-11-22")?.person, undefined);
});
