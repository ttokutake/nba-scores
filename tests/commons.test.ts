import assert from "node:assert/strict";
import { test } from "vitest";
import { credit, portraitFile } from "../src/commons.ts";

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
