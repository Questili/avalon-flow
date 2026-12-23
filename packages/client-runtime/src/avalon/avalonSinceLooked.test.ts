// oxlint-disable effecttsgo/global-date -- Pure view tests construct fixed Date instants outside an Effect runtime.
import {
  AvalonAgentId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonDocDetail,
  type AvalonDocLatestSlim,
  type AvalonProjectPage,
  type AvalonWorkHistoryItem,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonDocLookedUpTo,
  avalonDocSinceLooked,
  avalonSinceWhen,
  mergePinnedDocSinceLooked,
  mergePinnedProjectSinceLooked,
  pinEntryLookedAt,
} from "./avalonSinceLooked.ts";
import type { AvalonWorkNames } from "./avalonWork.ts";
const rheaId = AvalonPersonId.make("rhea");
const meeraId = AvalonPersonId.make("meera");
const zoyaId = AvalonPersonId.make("zoya");
const chiefId = AvalonAgentId.make("chief");

const rhea = { _tag: "person", personId: rheaId } as const;
const meera = { _tag: "person", personId: meeraId } as const;
const zoya = { _tag: "person", personId: zoyaId } as const;
const chief = { _tag: "agent", agentId: chiefId } as const;

const names: AvalonWorkNames = {
  people: new Map([
    [rheaId, "Rhea"],
    [meeraId, "Meera"],
    [zoyaId, "Zoya"],
  ]),
  agents: new Map([[chiefId, "Chief of staff"]]),
  me: rheaId,
  owner: rheaId,
  zone: "UTC",
  readerZone: "UTC",
};

// Friday, 27 Nov 2026 14:00 UTC
const now = new Date("2026-11-27T14:00:00.000Z");

function docVersion(overrides: Partial<AvalonDocLatestSlim> = {}): AvalonDocLatestSlim {
  return {
    version: 3,
    at: "2026-11-26T10:00:00.000Z",
    kind: "edited",
    summary: "Updated cold-chain pricing",
    provenance: { by: meera },
    ...overrides,
  };
}

function doc(overrides: Partial<AvalonDocDetail> = {}): AvalonDocDetail {
  return {
    recordId: AvalonRecordId.make("rec-d3"),
    key: AvalonRecordKey.make("D-3"),
    title: "Juniper Cold Chain brief",
    owner: chief,
    kind: "brief",
    sensitive: false,
    archived: false,
    bodyKind: "markdown",
    latest: {
      version: 4,
      at: "2026-11-26T12:00:00.000Z",
      kind: "edited",
      summary: "Updated cold-chain pricing",
      provenance: { by: meera },
      bodyKind: "markdown",
    },
    version: {
      version: 4,
      at: "2026-11-26T12:00:00.000Z",
      kind: "edited",
      summary: "Updated cold-chain pricing",
      provenance: { by: meera },
      bodyKind: "markdown",
    },
    lookedAt: "2026-11-24T12:00:00.000Z",
    body: "Body",
    outline: [],
    links: [],
    ...overrides,
  } as unknown as AvalonDocDetail;
}

function projectItem(overrides: Partial<AvalonWorkHistoryItem> = {}): AvalonWorkHistoryItem {
  return {
    seq: 10,
    at: "2026-11-26T10:00:00.000Z",
    by: meera,
    via: "owner",
    kind: "updated",
    fields: [{ field: "state", from: "open", to: "done" }],
    record: {
      recordId: AvalonRecordId.make("rec-w12"),
      key: AvalonRecordKey.make("W-12"),
      list: "work",
      title: "Confirm cold-chain carrier",
    },
    ...overrides,
  } as unknown as AvalonWorkHistoryItem;
}

describe("avalonSinceWhen", () => {
  it("formats earlier today, yesterday, weekdays within 6 days, and dates further back", () => {
    expect(avalonSinceWhen("2026-11-27T08:00:00.000Z", now, names)).toBe("since earlier today");
    expect(avalonSinceWhen("2026-11-26T22:00:00.000Z", now, names)).toBe("since yesterday");
    expect(avalonSinceWhen("2026-11-24T12:00:00.000Z", now, names)).toBe("since Tuesday");
    expect(avalonSinceWhen("2026-11-21T12:00:00.000Z", now, names)).toBe("since Saturday");
    expect(avalonSinceWhen("2026-11-12T12:00:00.000Z", now, names)).toMatch(
      /^since (12 Nov|Nov 12)$/,
    );
    expect(avalonSinceWhen("2025-11-12T12:00:00.000Z", now, names)).toMatch(
      /^since (12 Nov 2025|Nov 12, 2025)$/,
    );
  });

  it("uses the reader's time zone for day boundaries", () => {
    const istNames: AvalonWorkNames = { ...names, zone: "UTC", readerZone: "Asia/Kolkata" };
    // 2026-11-27T14:00Z is 19:30 IST on 27 Nov; 2026-11-26T19:00Z is 00:30 IST on 27 Nov (same day in IST).
    expect(avalonSinceWhen("2026-11-26T19:00:00.000Z", now, istNames)).toBe("since earlier today");
  });
});

describe("avalonDocSinceLooked", () => {
  it("formats server-filtered versions, opens a diff from `from`, and keeps agent-for-reader edits", () => {
    const summary: NonNullable<AvalonDocDetail["sinceLooked"]> = {
      total: 4,
      from: 2,
      versions: [
        docVersion({
          version: 6,
          at: "2026-11-26T14:00:00.000Z",
          summary: "Tightened delivery SLA",
          provenance: { by: chief },
          askedBy: rheaId,
        }),
        docVersion({
          version: 5,
          at: "2026-11-26T12:00:00.000Z",
          summary: "Added customs checklist",
          provenance: { by: meera },
        }),
        docVersion({
          version: 4,
          at: "2026-11-25T09:00:00.000Z",
          summary: "Fixed typos",
          provenance: { by: zoya },
        }),
      ],
    };
    const d = doc({
      version: { ...doc().version, version: 6 },
      latest: { ...doc().latest, version: 6 },
      sinceLooked: summary,
    });
    const view = avalonDocSinceLooked(d, "2026-11-24T12:00:00.000Z", summary, names, now);
    expect(view).toEqual({
      lead: "4 changes since Tuesday",
      lines: ["Chief of staff, for you: Tightened delivery SLA", "Meera: Added customs checklist"],
      more: "and 2 more",
      text: "4 changes since Tuesday: Chief of staff, for you: Tightened delivery SLA · Meera: Added customs checklist · and 2 more",
      variants: [
        "4 changes since Tuesday: Chief of staff, for you: Tightened delivery SLA · Meera: Added customs checklist · and 2 more",
        "4 changes since Tuesday: Chief of staff, for you: Tightened delivery SLA · and 3 more",
      ],
      opens: { kind: "diff", from: 2, to: 6 },
      accessibilityLabel:
        "4 changes since Tuesday: Chief of staff, for you: Tightened delivery SLA · Meera: Added customs checklist · and 2 more. Compare with the version you last saw.",
    });
  });

  it("returns null when the single change since looked is already named by the doc's Updated line", () => {
    const sameVersion: NonNullable<AvalonDocDetail["sinceLooked"]> = {
      total: 1,
      from: 1,
      versions: [
        docVersion({
          version: 2,
          at: "2026-11-27T13:24:00.000Z",
          summary: 'Changed "When this applies" by hand',
          provenance: { by: meera },
        }),
      ],
    };
    const d2 = doc({
      version: { ...doc().version, version: 2, summary: 'Changed "When this applies" by hand' },
      latest: { ...doc().latest, version: 2, summary: 'Changed "When this applies" by hand' },
      sinceLooked: sameVersion,
    });
    expect(
      avalonDocSinceLooked(d2, "2026-11-27T10:00:00.000Z", sameVersion, names, now),
    ).toBeNull();

    // If the reader saved a newer version after Meera's edit, the Updated line names v3, not v2.
    const d3 = doc({
      version: {
        ...doc().version,
        version: 3,
        provenance: { ...doc().version.provenance, by: rhea },
      },
      latest: {
        ...doc().latest,
        version: 3,
        provenance: { ...doc().latest.provenance, by: rhea },
      },
      sinceLooked: sameVersion,
    });
    const kept = avalonDocSinceLooked(d3, "2026-11-27T10:00:00.000Z", sameVersion, names, now);
    expect(kept?.text).toBe(
      '1 change since earlier today: Meera: Changed "When this applies" by hand',
    );

    // Two or more changes are still drawn even when the newest matches doc.version.
    const twoChanges: NonNullable<AvalonDocDetail["sinceLooked"]> = {
      total: 2,
      from: 1,
      versions: [
        docVersion({ version: 3, at: "2026-11-27T13:24:00.000Z", summary: "Second edit" }),
        docVersion({ version: 2, at: "2026-11-27T12:00:00.000Z", summary: "First edit" }),
      ],
    };
    const dTwo = doc({
      version: { ...doc().version, version: 3 },
      latest: { ...doc().latest, version: 3 },
      sinceLooked: twoChanges,
    });
    expect(
      avalonDocSinceLooked(dTwo, "2026-11-27T10:00:00.000Z", twoChanges, names, now)?.lead,
    ).toBe("2 changes since earlier today");
  });

  it("returns null upTo for old or explicit versions and older hosts", () => {
    expect(avalonDocLookedUpTo(doc({ lookedAt: undefined }), { isLatest: true })).toBeNull();
    expect(avalonDocLookedUpTo(doc(), { isLatest: false })).toBeNull();
    expect(avalonDocLookedUpTo(doc(), { isLatest: true })).toBe("2026-11-26T12:00:00.000Z");
  });
});

describe("pinning across live re-reads", () => {
  it("keeps the initial entry mark for the whole visit and resets for another record", () => {
    const first = pinEntryLookedAt(null, AvalonRecordId.make("rec-1"), "2026-11-24T12:00:00.000Z");
    const afterLook = pinEntryLookedAt(
      first,
      AvalonRecordId.make("rec-1"),
      "2026-11-27T14:00:00.000Z",
    );
    expect(afterLook?.lookedAt).toBe("2026-11-24T12:00:00.000Z");
    const other = pinEntryLookedAt(afterLook, AvalonRecordId.make("rec-2"), null);
    expect(other?.lookedAt).toBeNull();
  });

  it("keeps a doc summary when looked moves the mark, and merges live arrivals without losing `from`", () => {
    const initial: NonNullable<AvalonDocDetail["sinceLooked"]> = {
      total: 1,
      from: 2,
      versions: [docVersion({ version: 3, at: "2026-11-26T10:00:00.000Z" })],
    };
    const pinned = mergePinnedDocSinceLooked(
      null,
      AvalonRecordId.make("rec-d3"),
      "2026-11-24T12:00:00.000Z",
      initial,
    );
    // Re-read after `looked` moved the mark to v3: server omits sinceLooked, pinned stays.
    const afterMark = mergePinnedDocSinceLooked(
      pinned,
      AvalonRecordId.make("rec-d3"),
      "2026-11-26T10:00:00.000Z",
      undefined,
    );
    expect(afterMark?.sinceLooked).toEqual(initial);
    // Live edit v4 arrives after the moved mark: joins the pinned summary with original `from: 2`.
    const live: NonNullable<AvalonDocDetail["sinceLooked"]> = {
      total: 1,
      from: 3,
      versions: [docVersion({ version: 4, at: "2026-11-27T14:01:00.000Z", summary: "Added note" })],
    };
    const afterLive = mergePinnedDocSinceLooked(
      afterMark,
      AvalonRecordId.make("rec-d3"),
      "2026-11-26T10:00:00.000Z",
      live,
    );
    expect(afterLive?.sinceLooked?.from).toBe(2);
    expect(afterLive?.sinceLooked?.total).toBe(2);
    expect(afterLive?.sinceLooked?.versions.map((v) => v.version)).toEqual([4, 3]);
    // Re-rendering with the same inputs returns the exact same reference (no render loop).
    expect(
      mergePinnedDocSinceLooked(
        afterLive,
        AvalonRecordId.make("rec-d3"),
        "2026-11-26T10:00:00.000Z",
        live,
      ),
    ).toBe(afterLive);
    // A second live edit v5 before the mark moves again does not double-count v4.
    const live2: NonNullable<AvalonDocDetail["sinceLooked"]> = {
      total: 2,
      from: 3,
      versions: [
        docVersion({ version: 5, at: "2026-11-27T14:02:00.000Z", summary: "Second note" }),
        docVersion({ version: 4, at: "2026-11-27T14:01:00.000Z", summary: "Added note" }),
      ],
    };
    const afterLive2 = mergePinnedDocSinceLooked(
      afterLive,
      AvalonRecordId.make("rec-d3"),
      "2026-11-26T10:00:00.000Z",
      live2,
    );
    expect(afterLive2?.sinceLooked?.from).toBe(2);
    expect(afterLive2?.sinceLooked?.total).toBe(3);
    expect(afterLive2?.sinceLooked?.versions.map((v) => v.version)).toEqual([5, 4, 3]);
  });

  it("pins the fresh copy on a revisit, not the cached one read before this app's last look", () => {
    const doc = AvalonRecordId.make("rec-d10");
    const v3 = "2026-11-27T09:00:00.000Z";
    const v5 = "2026-11-27T11:16:00.000Z";
    const seenBefore: NonNullable<AvalonDocDetail["sinceLooked"]> = {
      total: 2,
      from: 3,
      versions: [docVersion({ version: 5, at: v5 }), docVersion({ version: 4 })],
    };
    const newer: NonNullable<AvalonDocDetail["sinceLooked"]> = {
      total: 2,
      from: 5,
      versions: [
        docVersion({ version: 7, at: "2026-11-27T13:30:00.000Z" }),
        docVersion({ version: 6, at: "2026-11-27T13:20:00.000Z" }),
      ],
    };
    // The cache's copy from the earlier visit draws first; this app already moved the mark to v5.
    const cached = mergePinnedDocSinceLooked(null, doc, v3, seenBefore, v5);
    const fresh = mergePinnedDocSinceLooked(cached, doc, v5, newer, v5);
    expect(fresh?.sinceLooked).toEqual(newer);
    expect(fresh?.lookedAt).toBe(v5);

    // Within one visit the line stays after this visit's own look moves the mark to v5.
    const opened = mergePinnedDocSinceLooked(null, doc, v3, seenBefore, null);
    const reread = mergePinnedDocSinceLooked(opened, doc, v5, undefined, v5);
    expect(reread?.sinceLooked).toEqual(seenBefore);
    expect(reread?.lookedAt).toBe(v3);

    const project = AvalonRecordId.make("rec-p1");
    const cachedPage = mergePinnedProjectSinceLooked(
      null,
      project,
      v3,
      { total: 1, items: [projectItem({ seq: 10 })] },
      v5,
    );
    const freshPage = mergePinnedProjectSinceLooked(
      cachedPage,
      project,
      v5,
      { total: 1, items: [projectItem({ seq: 12 })] },
      v5,
    );
    expect(freshPage?.sinceLooked?.items.map((i) => i.seq)).toEqual([12]);
  });

  it("keeps a project summary when looked moves the mark and merges live arrivals", () => {
    const initial: NonNullable<AvalonProjectPage["sinceLooked"]> = {
      total: 1,
      items: [projectItem({ seq: 10 })],
    };
    const pinned = mergePinnedProjectSinceLooked(
      null,
      AvalonRecordId.make("rec-p1"),
      "2026-11-24T12:00:00.000Z",
      initial,
    );
    const afterMark = mergePinnedProjectSinceLooked(
      pinned,
      AvalonRecordId.make("rec-p1"),
      "2026-11-27T14:00:00.000Z",
      undefined,
    );
    expect(afterMark?.sinceLooked).toEqual(initial);
    const live: NonNullable<AvalonProjectPage["sinceLooked"]> = {
      total: 2,
      items: [projectItem({ seq: 12 }), projectItem({ seq: 11 })],
    };
    const afterLive = mergePinnedProjectSinceLooked(
      afterMark,
      AvalonRecordId.make("rec-p1"),
      "2026-11-27T14:00:00.000Z",
      live,
    );
    expect(afterLive?.sinceLooked?.total).toBe(3);
    expect(afterLive?.sinceLooked?.items.map((i) => i.seq)).toEqual([12, 11, 10]);
  });
});
