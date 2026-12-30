import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineNoteMention,
  AvalonEngineRecordNote,
} from "@t3tools/contracts/avalonEngineNotes";
import { describe, expect, it } from "vite-plus/test";

import { avalonApplyMention, avalonMentionQuery } from "../avalonGroups.ts";
import {
  avalonKeptRequest,
  avalonNoteBodyMarkdown,
  avalonNoteBodyRuns,
  avalonNoteMentionTargets,
  avalonRecordNotesJoined,
} from "./notes.ts";

const person = (id: string, name: string, handle?: string): AvalonEngineNoteMention => ({
  personId: AvalonPersonId.make(id),
  name,
  ...(handle === undefined ? {} : { handle }),
});

const note = (
  seq: number,
  body: string,
  mentions: ReadonlyArray<AvalonEngineNoteMention> = [],
): AvalonEngineRecordNote => ({
  noteId: `enote_${seq}`,
  recordId: "tasks:1",
  seq,
  author: { kind: "person", id: "rhea", name: "Rhea" },
  body,
  mentions: [...mentions],
  files: [],
  createdAt: seq * 1_000,
  removed: false,
  canRemove: true,
});

describe("engine notes helpers", () => {
  it("sends the same words again under the same request, and new words under a new one", () => {
    let made = 0;
    const newId = () => `r${(made += 1)}`;
    const first = avalonKeptRequest(null, "chief: hello", newId);
    expect(avalonKeptRequest(first, "chief: hello", newId)).toEqual(first);
    expect(avalonKeptRequest(first, "chief: hello again", newId).requestId).toBe("r2");
    expect(avalonKeptRequest(null, "chief: hello", newId).requestId).toBe("r3");
  });

  it("merges older and newer comment pages in ascending order without duplicates", () => {
    const merged = avalonRecordNotesJoined(
      [note(3, "third"), note(2, "updated second")],
      [note(1, "first"), note(2, "old second")],
    );
    expect(merged.map((entry) => [entry.seq, entry.body])).toEqual([
      [1, "first"],
      [2, "updated second"],
      [3, "third"],
    ]);
  });

  it("builds @mention targets excluding the viewer and disambiguating shared names", () => {
    const mentionable = [
      person("rhea", "Rhea", "rhea"),
      person("sam-1", "Sam", "sam-p"),
      person("sam-2", "Sam", "sam-l"),
      person("dev", "Dev", "dev-k"),
    ];
    const targets = avalonNoteMentionTargets(mentionable, "rhea");
    expect(targets.map((target) => target.insert)).toEqual(["Sam", "sam-p", "sam-l", "Dev"]);
    const query = avalonMentionQuery("Ask @de", 7, targets);
    expect(query?.matches.map((match) => match.name)).toEqual(["Dev"]);
    const applied = avalonApplyMention("Ask @de", query!.start, 7, query!.matches[0]!.insert);
    expect(applied.text).toBe("Ask @Dev ");
  });

  it("highlights confirmed mentions and splits native body runs accurately", () => {
    const dev = person("dev", "Dev", "dev-k");
    const sample = note(1, "Please check @Dev and @dev-k (not @Nita).", [dev]);
    expect(avalonNoteBodyMarkdown(sample)).toBe(
      "Please check **@Dev** and **@dev-k** (not @Nita).",
    );
    expect(avalonNoteBodyRuns(sample)).toEqual([
      { offset: 0, text: "Please check ", mention: false },
      { offset: 13, text: "@Dev", mention: true },
      { offset: 21, text: " and ", mention: false },
      { offset: 26, text: "@dev-k", mention: true },
      { offset: 36, text: " (not @Nita).", mention: false },
    ]);
  });
});
