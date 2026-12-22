import type { KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import {
  findSpaceRecordsWithUrl,
  movesForEvent,
  systemWho,
} from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";

const GITHUB_ISSUE_URL_RE = /https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/issues\/([1-9][0-9]*)/gi;

/**
 * A merged PR or a closed issue runs the closing move (`on: merged` / `on: closed`) on every live
 * Space record linked to it, with no agent turn involved. A merge also returns any GitHub issues
 * linked to those records, for Avalon Flow to close.
 */
export const githubClosed = Effect.fn("KinGitHubEntries.githubClosed")(function* (input: {
  readonly orgId: KinOrgId;
  readonly repo: string;
  readonly number: number;
  readonly item: "pull_request" | "issue";
}) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const company = yield* store.company(input.orgId);
  const pull = input.item === "pull_request";
  const url = `https://github.com/${input.repo}/${pull ? "pull" : "issues"}/${input.number}`;
  const eventName = pull ? "merged" : "closed";
  const matched = yield* findSpaceRecordsWithUrl(input.orgId, url, company);
  const who = systemWho("github");

  for (const rec of matched) {
    if (company.paused.has(rec.space)) continue;
    const moves = movesForEvent(rec.cKind, rec.row.stage, eventName);
    if (moves.length === 0) continue;
    yield* store.act(input.orgId, who, {
      requestId: `github:${input.item}:${input.repo.toLowerCase()}#${input.number}:${rec.id}`,
      via: "github",
      commands: [{ do: "move", id: rec.id, by: moves[0]! }],
    });
  }

  const issues: Array<{ readonly repo: string; readonly number: number }> = [];
  if (pull && matched.length > 0) {
    const seen = new Set<string>();
    const addIssue = (text: string) => {
      for (const match of text.matchAll(GITHUB_ISSUE_URL_RE)) {
        const repo = match[1]!;
        const number = Number(match[2]);
        const key = `${repo.toLowerCase()}#${number}`;
        if (!seen.has(key)) {
          seen.add(key);
          issues.push({ repo, number });
        }
      }
    };
    for (const rec of matched) {
      for (const field of Object.values(rec.cKind.fields)) {
        if (field.ty.t !== "text" && field.ty.t !== "texts") continue;
        const value = rec.row.cells[field.name];
        if (typeof value === "string") addIssue(value);
        else if (Array.isArray(value)) {
          for (const item of value) if (typeof item === "string") addIssue(item);
        }
      }
    }
    const hasLinksTable = yield* sql`SELECT 1 FROM sqlite_master
      WHERE type = 'table' AND name = 'kin_record_links' LIMIT 1`;
    if (hasLinksTable.length > 0) {
      const links = yield* sql<{ target: string }>`SELECT DISTINCT target FROM kin_record_links
        WHERE org_id = ${input.orgId} AND kind = 'url'
          AND record_id IN ${sql.in(matched.map((rec) => rec.id))}
        ORDER BY target`;
      for (const link of links) addIssue(link.target);
    }
  }

  return { entries: matched.length, issues };
});
