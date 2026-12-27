import assert from "node:assert/strict";
import { test } from "vitest";
import { credit, playerInfo } from "../src/commons.ts";

const portraitFile = (...args: Parameters<typeof playerInfo>) =>
  playerInfo(...args)?.file;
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
    assert.equal(info?.file, undefined);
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
  assert.equal(info?.file, file);
  assert.equal(info?.draft, undefined);
});
