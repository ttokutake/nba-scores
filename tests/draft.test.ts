import assert from "node:assert/strict";
import { test } from "vitest";
import { draftPick } from "../src/draft.ts";

test("retain the selecting team at draft time despite relocations and later trades", () => {
  for (const [id, year, round, pick, team] of [
    ["Q46040", 2005, 1, 4, "NOH"],
    ["Q460246", 2005, 2, 33, "NOH"],
    ["Q196185", 2008, 1, 4, "SEA"],
    ["Q313389", 2008, 1, 24, "SEA"],
    ["Q949454", 2008, 2, 32, "SEA"],
    ["Q1530916", 2008, 2, 46, "SEA"],
    ["Q1777248", 2008, 2, 50, "SEA"],
    ["Q371250", 2008, 2, 56, "SEA"],
    ["Q23771652", 2016, 1, 8, "SAC"],
    ["Q5289916", 2016, 1, 11, "ORL"],
    ["Q5548413", 2016, 1, 13, "PHX"],
    ["Q19895687", 2016, 1, 28, "PHX"],
    ["Q24761491", 2016, 2, 38, "MIL"],
    ["Q18352238", 2016, 2, 42, "UTA"],
    ["Q6758372", 2016, 2, 55, "BKN"],
    ["Q52004832", 2018, 2, 49, "SAS"],
    ["Q79898028", 2021, 2, 40, "NOP"],
    ["Q106818127", 2025, 2, 43, "UTA"],
  ] as const) {
    const result = draftPick(id);
    assert.ok(result?.revision, id);
    const { revision: _, ...selection } = result;
    assert.deepEqual(selection, { year, round, pick, team }, id);
  }
});
