import * as Effect from "effect/Effect";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  findSpaceRecordsWithUrl,
  movesForEvent,
  systemWho,
  type ViewedRecord,
} from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";

const ITEM_URL = /https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/(issues|pull)\/([1-9][0-9]*)/gi;

/** What a pull request did, as a move names it in `on`. `closed` is without a merge. */
export interface PullEvent {
  readonly did: "review_asked" | "merged" | "closed";
  /** Tells one time from the next: each moves a record once, whatever people do with it after. */
  readonly at: string;
}

/** The GitHub issues and pull requests a record's own text names. */
const itemsNamed = (records: ReadonlyArray<ViewedRecord>) => {
  const found = new Map<string, { repo: string; number: number; item: string }>();
  for (const { cKind, row } of records)
    for (const { name, ty } of Object.values(cKind.fields)) {
      if (ty.t !== "text" && ty.t !== "texts") continue;
      for (const text of [row.cells[name]].flat())
        for (const match of typeof text === "string" ? text.matchAll(ITEM_URL) : []) {
          const [url, repo = "", item = "", number] = match;
          found.set(url.toLowerCase(), { repo, number: Number(number), item: item.toLowerCase() });
        }
    }
  return [...found.values()];
};

/**
 * Makes the move each live Space record linked to a pull request marks for what it did, with no
 * agent turn involved. A merge also returns the issues those records name, for Avalon Flow to close.
 */
export const followPull = Effect.fn("AvalonGitHubEntries.followPull")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly repo: string;
  readonly number: number;
  readonly event: PullEvent;
}) {
  const { orgId, repo, number, event } = input;
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const url = `https://github.com/${repo}/pull/${number}`;
  const matched = yield* findSpaceRecordsWithUrl(orgId, url, company);
  for (const rec of matched) {
    if (company.paused.has(rec.space)) continue;
    const [by] = movesForEvent(rec.cKind, rec.row.stage, event.did);
    if (by === undefined) continue;
    // Closed in favour of another one it names: the work goes on there.
    const pulls = itemsNamed([rec]).filter((one) => one.item === "pull");
    if (event.did === "closed" && pulls.length > 1) continue;
    const done = yield* store.act(orgId, systemWho("github"), {
      requestId: `github:${event.did}:${repo.toLowerCase()}#${number}:${event.at}:${rec.id}`,
      via: "github",
      commands: [{ do: "move", id: rec.id, by }],
    });
    if (!("ok" in done))
      yield* Effect.logWarning("Avalon couldn't move a record its pull request moves", {
        orgId,
        id: rec.id,
        did: event.did,
        why: "no" in done ? done.no : "It looks like another record.",
      });
  }
  const issues =
    event.did === "merged" ? itemsNamed(matched).filter((one) => one.item === "issues") : [];
  return { entries: matched.length, issues: issues.map(({ item: _, ...issue }) => issue) };
});
