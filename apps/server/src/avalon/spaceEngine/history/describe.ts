import { formatAvalonMoney } from "@t3tools/contracts/avalonCurrency";
import type { AvalonEngineFile } from "@t3tools/contracts/avalonEngineFiles";
import type {
  AvalonEngineHistoryActor,
  AvalonEngineHistoryEntry,
  AvalonEngineHistoryFieldChange,
  AvalonEngineHistoryVia,
  AvalonEngineUndoResult,
} from "@t3tools/contracts/avalonEngineHistory";
import { formatAvalonWhen, AVALON_TEXT_LOCALE } from "@t3tools/contracts/avalonWhen";

import { kindOfId } from "../engine.ts";
import type { C, CKind, T } from "../lang.ts";
import { WITH_NUMBER } from "../serials.ts";
import { rightsOf } from "../service/rights.ts";
import {
  formatMoneyValue,
  isLong,
  PRIVATE,
  shownAuto,
  stageLabels,
  titleOf,
  typeIn,
} from "../service/shapes.ts";
import { titleFields } from "../service/titleFields.ts";
import { isSyncBack, syncLabel } from "../sync/road.ts";
import { kindWords, labelOf, partLabel, optionLabel, readable } from "../service/words.ts";
import { payingFields } from "../takes.ts";
import type { Change, Cmd, Raw, RawRow, Who } from "../types.ts";

/** How long a person's own last act can be undone on the server. */
export const UNDO_WINDOW_MS = 60_000;

export type HistoryLookup = {
  readonly titles: ReadonlyMap<string, string>;
  readonly people: ReadonlyMap<string, string>;
  readonly files: ReadonlyMap<string, AvalonEngineFile>;
  readonly wakeups: ReadonlyMap<string, { readonly agentId: string; readonly name: string }>;
  readonly keys: ReadonlyMap<string, string>;
  readonly home: string;
  readonly locale?: string | undefined;
};

export type ParsedVia =
  | { readonly kind: "direct" }
  | { readonly kind: "turn"; readonly wakeupId: string; readonly forPersonId?: string }
  | { readonly kind: "agent"; readonly agentId: string; readonly forPersonId?: string }
  | { readonly kind: "coding_agent"; readonly sessionId: string }
  | { readonly kind: "undo"; readonly targetSeq?: number }
  | { readonly kind: "for"; readonly forPersonId: string }
  /** From a person's own mail (`OWN_ROAD`), which nobody else is told. */
  | { readonly kind: "own" }
  | { readonly kind: "other"; readonly raw: string };

/** What people call each way a change can come in; anything else is only the app's own. */
const SOURCES = new Map([
  ["movein", "Moving in"],
  ["import", "Import"],
  ["import-undo", "Undoing an import"],
  ["feed", "Feed"],
  ["mail", "Mail"],
  ["adjust", "Settings"],
  ["repeats", "Repeats"],
  ["promises", "Promises and dates"],
  ["bill", "Bills"],
  ["bills.check", "Bills"],
]);

/** A removed record put back: it changes no field, so only this says what happened. */
const isPutBack = (change: Change) =>
  change.op === "edit" && (/^undo:.*:back$/.test(change.via) || isSyncBack(change.via));

const FOR_SUFFIX = /:for:([^:]+)$/;

export const parseVia = (raw: string): ParsedVia => {
  const trimmed = raw.trim();
  if (syncLabel(trimmed) !== undefined) return { kind: "other", raw: trimmed };
  if (["", "rpc", "app", "example"].includes(trimmed) || /^(rpc|many):/.test(trimmed))
    return { kind: "direct" };
  if (trimmed === "own") return { kind: "own" };
  if (trimmed === "undo") return { kind: "undo" };
  if (trimmed.startsWith("undo:")) {
    const seq = Number(trimmed.slice(5));
    return Number.isSafeInteger(seq) && seq >= 0
      ? { kind: "undo", targetSeq: seq }
      : { kind: "undo" };
  }
  const forMatch = FOR_SUFFIX.exec(trimmed);
  const forPersonId = forMatch?.[1];
  const head = forMatch ? trimmed.slice(0, forMatch.index) : trimmed;
  if (head.startsWith("turn:") && head.length > 5) {
    return {
      kind: "turn",
      wakeupId: head.slice(5),
      ...(forPersonId === undefined ? {} : { forPersonId }),
    };
  }
  if (head.startsWith("agent:") && head.length > 6) {
    return {
      kind: "agent",
      agentId: head.slice(6),
      ...(forPersonId === undefined ? {} : { forPersonId }),
    };
  }
  if (head.startsWith("key:") && head.length > 4)
    return { kind: "coding_agent", sessionId: head.slice(4) };
  if (head.startsWith("for:") && head.length > 4)
    return { kind: "for", forPersonId: head.slice(4) };
  return { kind: "other", raw: trimmed };
};

const idsIn = (value: Raw | undefined): ReadonlyArray<string> =>
  Array.isArray(value)
    ? value.filter((one): one is string => typeof one === "string")
    : typeof value === "string"
      ? [value]
      : [];

/** Every id mentioned in already viewer-filtered changes, so lookups run once per page. */
export const collectHistoryRefs = (
  c: C,
  items: ReadonlyArray<{ readonly row: RawRow; readonly change: Change }>,
) => {
  const records = new Set<string>();
  const people = new Set<string>();
  const files = new Set<string>();
  const wakeups = new Set<string>();
  const keys = new Set<string>();

  for (const { row, change } of items) {
    records.add(row.id);
    if (change.by) people.add(change.by);
    const parsed = parseVia(change.via);
    if (parsed.kind === "turn") {
      wakeups.add(parsed.wakeupId);
      if (parsed.forPersonId) people.add(parsed.forPersonId);
    } else if (parsed.kind === "agent") {
      people.add(parsed.agentId);
      if (parsed.forPersonId) people.add(parsed.forPersonId);
    } else if (parsed.kind === "coding_agent") {
      keys.add(parsed.sessionId);
    } else if (parsed.kind === "for") {
      people.add(parsed.forPersonId);
    }
    const kind = c.kinds[row.kind];
    if (!kind) continue;
    for (const titleField of titleFields(kind)) {
      const t = typeIn(kind, titleField)?.t;
      const v = row.cells[titleField];
      if (t === "link" || t === "links") for (const id of idsIn(v)) records.add(id);
      if (t === "person" || t === "people") for (const id of idsIn(v)) people.add(id);
    }
    for (const side of [change.was, change.became]) {
      for (const [name, value] of Object.entries(side)) {
        const t = typeIn(kind, name)?.t;
        if (t === "link" || t === "links") for (const id of idsIn(value)) records.add(id);
        else if (t === "person" || t === "people") for (const id of idsIn(value)) people.add(id);
        else if (t === "file" || t === "files") for (const id of idsIn(value)) files.add(id);
      }
    }
  }
  return { records, people, files, wakeups, keys };
};

const DAY_RE = /^(\d{4})-(\d\d)-(\d\d)$/;
const MOMENT_RE = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/;

const formatDateValue = (value: string, locale: string = AVALON_TEXT_LOCALE): string => {
  const day = DAY_RE.exec(value);
  if (day) {
    const ms = Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]), 12, 0);
    return formatAvalonWhen(ms, "dateYear", { zone: "UTC", locale });
  }
  const moment = MOMENT_RE.exec(value);
  if (moment) {
    const ms = Date.UTC(
      Number(moment[1]),
      Number(moment[2]) - 1,
      Number(moment[3]),
      Number(moment[4]),
      Number(moment[5]),
    );
    return formatAvalonWhen(ms, "dateTimeYear", { zone: "UTC", locale });
  }
  return value;
};

const fieldLabel = (kind: CKind | undefined, name: string): string => {
  if (name === "stage") return "Stage";
  return kind === undefined ? readable(name) : partLabel(kind, name);
};

const stageLabel = (kind: CKind | undefined, stage: string): string => {
  if (!kind) return readable(stage);
  return stageLabels(kind).find((one) => one.id === stage)?.label ?? readable(stage);
};

const formatTypedValue = (
  kind: CKind | undefined,
  name: string,
  type: T | undefined,
  value: Raw | undefined,
  currency: string | null,
  lookup: HistoryLookup,
): string | null => {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value) && value.length === 0) return null;
  if (typeof value === "string" && value === "") return null;

  if (name === "stage" && typeof value === "string") return stageLabel(kind, value);
  if (!type) {
    if (typeof value === "boolean") return value ? "Yes" : "No";
    if (Array.isArray(value)) return value.join(", ");
    if (typeof value === "object")
      return Object.entries(value)
        .map(([code, minor]) => formatAvalonMoney(minor, code))
        .join(", ");
    return String(value);
  }
  switch (type.t) {
    case "choice":
      return typeof value === "string"
        ? optionLabel(value, kind?.d.fields[name] as never)
        : String(value);
    case "bool":
      return value ? "Yes" : "No";
    case "money":
      return formatMoneyValue(type, value, currency, lookup.home, ", ");
    case "num": {
      const formatted =
        typeof value === "number" && type.places !== undefined
          ? String(Number(value.toFixed(type.places)))
          : String(value);
      return type.unit ? `${formatted} ${type.unit}` : formatted;
    }
    case "date":
      return typeof value === "string" ? formatDateValue(value, lookup.locale) : String(value);
    case "person":
    case "people":
      return idsIn(value)
        .map((id) => lookup.people.get(id) ?? "Someone")
        .join(", ");
    case "link":
    case "links":
      return idsIn(value)
        .map((id) => lookup.titles.get(id) ?? PRIVATE)
        .join(", ");
    case "file":
    case "files":
      return idsIn(value)
        .map((id) => lookup.files.get(id)?.name ?? PRIVATE)
        .join(", ");
    case "texts":
      return idsIn(value).join(", ");
    default:
      return String(value);
  }
};

const joinLabels = (labels: ReadonlyArray<string>): string => {
  if (labels.length === 0) return "";
  if (labels.length === 1) return labels[0]!;
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels[0]}, ${labels[1]} and ${labels.length - 2} more`;
};

const isLongDiff = (
  kind: CKind | undefined,
  name: string,
  from: string | null,
  to: string | null,
) =>
  (kind !== undefined && isLong(kind, name)) ||
  (from !== null && (from.length > 80 || from.includes("\n"))) ||
  (to !== null && (to.length > 80 || to.includes("\n")));

/**
 * Formats one logged change for a specific viewer. Returns undefined when the change only touched
 * fields this viewer can't see (so it is neither shown nor counted).
 */
export const buildHistoryEntry = (input: {
  readonly c: C;
  readonly who: Who;
  readonly row: RawRow;
  /** The record whose page this is read on; none for a list of what happened anywhere. */
  readonly about?: string;
  /** It was removed since, so its line must not offer to open it. */
  readonly gone?: boolean;
  readonly change: Change;
  readonly lookup: HistoryLookup;
}): AvalonEngineHistoryEntry | undefined => {
  const { c, who, row, about, gone, change, lookup } = input;
  const own = row.id === about;
  const kind = c.kinds[row.kind];
  const words = kind
    ? kindWords(kind.name, kind.d as never)
    : { one: readable(row.kind), many: readable(row.kind) };
  const oneLower = words.one.toLowerCase();
  const title = lookup.titles.get(row.id) ?? (kind ? titleOf(c, row, lookup) : words.one);

  const keys = [...new Set([...Object.keys(change.was), ...Object.keys(change.became)])];
  const all: Array<AvalonEngineHistoryFieldChange> = [];
  const defaultStage = kind?.stages[0];

  for (const name of keys) {
    if (!who.owner && !(name in row.cells)) continue;
    const type = kind ? typeIn(kind, name) : undefined;
    const cur = row.currencies?.[name] ?? row.currency;
    const from = formatTypedValue(kind, name, type, change.was[name], cur, lookup);
    const to = formatTypedValue(kind, name, type, change.became[name], cur, lookup);
    if (from === to) continue;
    // Skip the automatic starting stage on record creation so the summary stays concise.
    if (change.op === "add" && name === "stage" && change.became[name] === defaultStage) continue;
    all.push({
      field: name,
      label: fieldLabel(kind, name),
      from,
      to,
      ...(isLongDiff(kind, name, from, to) ? { long: true } : {}),
    });
  }
  // What the app notes for itself and no page shows only confuses beside what a person did.
  const told = all.filter((one) => {
    const field = kind?.fields[one.field];
    return !field?.d.auto || shownAuto(c, field);
  });
  const changes = told.length > 0 ? told : all;

  // Two payments of one day have one name, and a removed one has no page left to tell them apart.
  const amountField =
    about !== undefined && !own && kind?.d.posted
      ? payingFields(c.kinds[kindOfId(about)]!, kind)?.amount
      : undefined;
  const amount =
    amountField === undefined || !(amountField in row.cells)
      ? null
      : formatTypedValue(
          kind,
          amountField,
          typeIn(kind!, amountField),
          row.cells[amountField],
          row.currencies?.[amountField] ?? row.currency,
          lookup,
        );

  /** Its page and the line itself already say what was added, and to what. */
  const isRepeated = ({ field, to }: AvalonEngineHistoryFieldChange) =>
    about !== undefined &&
    change.op === "add" &&
    (to === title || change.became[field] === about || (amount !== null && field === amountField));

  // Hidden-field-only edits and moves leave no visible diff, so they must disappear completely.
  if ((change.op === "edit" || change.op === "move") && changes.length === 0 && !isPutBack(change))
    return undefined;

  const parsedVia = parseVia(change.via);
  const service = syncLabel(change.via);
  const actor: AvalonEngineHistoryActor | null =
    change.by && service === undefined
      ? { id: change.by, name: lookup.people.get(change.by) ?? "Someone" }
      : null;
  let forWhom: AvalonEngineHistoryActor | undefined;
  let via: AvalonEngineHistoryVia | undefined;

  if (parsedVia.kind === "turn") {
    const wake = lookup.wakeups.get(parsedVia.wakeupId);
    via = {
      kind: "agent",
      ...(wake?.agentId ? { id: wake.agentId } : {}),
      name: wake?.name ?? "an agent",
    };
    if (parsedVia.forPersonId && parsedVia.forPersonId !== change.by)
      forWhom = {
        id: parsedVia.forPersonId,
        name: lookup.people.get(parsedVia.forPersonId) ?? "Someone",
      };
  } else if (parsedVia.kind === "agent") {
    via = {
      kind: "agent",
      id: parsedVia.agentId,
      name: lookup.people.get(parsedVia.agentId) ?? "an agent",
    };
    if (parsedVia.forPersonId && parsedVia.forPersonId !== change.by)
      forWhom = {
        id: parsedVia.forPersonId,
        name: lookup.people.get(parsedVia.forPersonId) ?? "Someone",
      };
  } else if (parsedVia.kind === "coding_agent") {
    // A person names their own keys, so a teammate reads only that a coding agent did it.
    const mine = who.owner || change.by === who.id;
    via = {
      kind: "coding_agent",
      ...(mine ? { id: parsedVia.sessionId } : {}),
      name: (mine ? lookup.keys.get(parsedVia.sessionId) : undefined) ?? "Coding agent",
    };
  } else if (parsedVia.kind === "undo") {
    via = { kind: "undo", name: "Undo" };
  } else if (parsedVia.kind === "for") {
    if (parsedVia.forPersonId !== change.by)
      forWhom = {
        id: parsedVia.forPersonId,
        name: lookup.people.get(parsedVia.forPersonId) ?? "Someone",
      };
  } else if (parsedVia.kind === "other") {
    const name = service ?? SOURCES.get(parsedVia.raw.split(":")[0]!) ?? "Avalon Flow";
    via = { kind: "other", name };
  }

  const targetRef =
    (title && title !== words.one ? `${oneLower} “${title}”` : oneLower) +
    (amount === null ? "" : `, ${amount}`);
  const stageChange = changes.find((one) => one.field === "stage");

  let summary: string;
  if (via?.kind === "undo") {
    if (isPutBack(change)) summary = own ? `Put this ${oneLower} back` : `Put ${targetRef} back`;
    else if (change.op === "reverse")
      summary = own ? `Undid adding this ${oneLower}` : `Undid adding ${targetRef}`;
    else if (stageChange?.to)
      summary = own
        ? `Undid move, back to ${stageChange.to}`
        : `Undid move on ${targetRef}, back to ${stageChange.to}`;
    else summary = own ? "Undid last change" : `Undid a change on ${targetRef}`;
  } else if (isPutBack(change)) {
    summary = own ? `Put this ${oneLower} back` : `Put ${targetRef} back`;
  } else if (change.op === "add") {
    const number = change.via.endsWith(WITH_NUMBER)
      ? changes.find((one) => kind?.fields[one.field]?.d.type === "serial")?.to
      : undefined;
    summary =
      (own ? `Added this ${oneLower}` : `Added ${targetRef}`) +
      (number ? ` with its old number${own ? ` ${number}` : ""}` : "");
  } else if (change.op === "reverse") {
    summary = own ? `Removed this ${oneLower}` : `Removed ${targetRef}`;
  } else if (change.op === "move" && stageChange?.to) {
    const moved =
      stageChange.from !== null
        ? `from ${stageChange.from} to ${stageChange.to}`
        : `to ${stageChange.to}`;
    summary = own ? `Moved ${moved}` : `Moved ${targetRef} ${moved}`;
  } else {
    const what = joinLabels(changes.map((one) => one.label));
    const step = stepTaken(kind, all);
    if (step !== undefined) summary = own ? step : `${step} on ${targetRef}`;
    else summary = own ? `Changed ${what}` : `Changed ${what} on ${targetRef}`;
  }

  return {
    seq: change.seq,
    at: change.at,
    record: {
      id: row.id,
      kind: row.kind,
      title,
      one: words.one,
      own,
      ...(gone === true ? { gone } : {}),
    },
    op: change.op,
    who: actor,
    ...(forWhom === undefined ? {} : { forWhom }),
    ...(via === undefined ? {} : { via }),
    summary,
    changes: change.op === "reverse" ? [] : changes.filter((one) => !isRepeated(one)),
  };
};

/**
 * The step's own words when it left the stage alone and only one step could have changed just this.
 * Known by a field only the app fills in, which no edit of a person's can change.
 */
const stepTaken = (
  kind: CKind | undefined,
  changes: ReadonlyArray<AvalonEngineHistoryFieldChange>,
): string | undefined => {
  const changed = new Set(changes.map((one) => one.field));
  const fits = Object.entries(kind?.d.moves ?? {}).filter(([id, move]) => {
    const sets = (kind?.sets[id] ?? []).map((one) => one.name);
    const may = new Set([
      ...sets,
      ...(move.asks ?? []),
      ...(move.offers ?? []),
      ...(move.clears ?? []),
    ]);
    return (
      sets.some((name) => kind?.fields[name]?.d.auto) &&
      sets.every((name) => changed.has(name)) &&
      [...changed].every((name) => may.has(name))
    );
  });
  const [only, another] = fits;
  return only === undefined || another !== undefined
    ? undefined
    : labelOf(only[0], only[1] as never);
};

type UndoRefusalReason = Extract<AvalonEngineUndoResult, { readonly _tag: "refused" }>["reason"];

export type UndoPlan =
  | {
      readonly ok: true;
      readonly commands: ReadonlyArray<Cmd>;
      readonly say: string;
      readonly seq: number;
      readonly until: number;
    }
  | {
      readonly ok: false;
      readonly reason: UndoRefusalReason;
      readonly say: string;
      readonly isMine: boolean;
      readonly withinWindow: boolean;
      readonly seq: number;
      readonly until: number;
      /** Whether it is only this person who may not, so the owners can be named. */
      readonly ownerCan?: true;
    };

/**
 * Decides whether a person's own latest change on a record can be undone right now, and builds
 * the exact commands to send through `store.act` (or the plain-word reason why not). `latest` is
 * the newest change they can read: one they can't must not be told by a refusal.
 */
export const planUndo = (input: {
  readonly c: C;
  readonly who: Who;
  readonly row: RawRow;
  readonly latest: Change | undefined;
  readonly nowMs: number;
  readonly superseded?: boolean;
  readonly requestedSeq?: number | undefined;
}): UndoPlan => {
  const { c, who, row, latest, nowMs, superseded, requestedSeq } = input;
  const none = (
    reason: UndoRefusalReason,
    say: string,
    opts: {
      isMine?: boolean;
      withinWindow?: boolean;
      seq?: number;
      until?: number;
      ownerCan?: true;
    } = {},
  ): UndoPlan => ({
    ok: false,
    reason,
    say,
    isMine: opts.isMine ?? false,
    withinWindow: opts.withinWindow ?? false,
    seq: opts.seq ?? 0,
    until: opts.until ?? 0,
    ...(opts.ownerCan ? { ownerCan: true } : {}),
  });

  if (latest === undefined) return none("nothing", "There is nothing to undo.");

  const until = latest.at + UNDO_WINDOW_MS;
  const isMine = latest.by === who.id;
  const withinWindow = nowMs - latest.at <= UNDO_WINDOW_MS;
  const parsed = parseVia(latest.via);

  if (superseded || (requestedSeq !== undefined && latest.seq !== requestedSeq)) {
    if (!superseded && isMine)
      return none("superseded", "You made another change after that, so it can't be undone.", {
        isMine: false,
        withinWindow,
        seq: latest.seq,
        until,
      });
    return none("superseded", "Someone else changed this after you, so it can't be undone.", {
      isMine: false,
      withinWindow,
      seq: superseded ? 0 : latest.seq,
      until,
    });
  }

  if (!isMine)
    return none("not_yours", "You can only undo your own last change.", {
      isMine: false,
      withinWindow,
      seq: latest.seq,
      until,
    });

  if (parsed.kind === "undo")
    return none("nothing", "That change was already undone.", {
      isMine: false,
      withinWindow,
      seq: latest.seq,
      until,
    });

  if (!withinWindow)
    return none("expired", "Too much time has passed to undo this.", {
      isMine: true,
      withinWindow: false,
      seq: latest.seq,
      until,
    });

  const kind = c.kinds[row.kind];
  if (!kind)
    return none("rule", "This Space changed since then, so it can't be undone.", {
      isMine: true,
      withinWindow: true,
      seq: latest.seq,
      until,
    });

  const words = kindWords(kind.name, kind.d as never);
  const oneLower = words.one.toLowerCase();
  const rights = rightsOf(c, who);

  if (latest.op === "reverse")
    return none("posted", `A removed ${oneLower} can't be put back. Add a new one instead.`, {
      isMine: true,
      withinWindow: true,
      seq: latest.seq,
      until,
    });

  if (latest.op === "add") {
    if (!rights.mayWith(row, "reverse"))
      return none("not_allowed", `You don't have permission to remove this ${oneLower}.`, {
        ownerCan: true,
        isMine: true,
        withinWindow: true,
        seq: latest.seq,
        until,
      });
    return {
      ok: true,
      commands: [{ do: "reverse", id: row.id }],
      say: `Undid adding this ${oneLower}.`,
      seq: latest.seq,
      until,
    };
  }

  const changedFieldNames = Object.keys(latest.was).filter((name) => name !== "stage");
  for (const name of changedFieldNames) {
    const field = kind.fields[name];
    if (!field)
      return none("rule", "This Space changed since that edit, so it can't be undone.", {
        isMine: true,
        withinWindow: true,
        seq: latest.seq,
        until,
      });
    if (field.d.type === "serial" && latest.was[name] === null && latest.became[name] != null)
      return none("rule", "This already has a number assigned, so it can't be undone.", {
        isMine: true,
        withinWindow: true,
        seq: latest.seq,
        until,
      });
    if (field.d.part)
      return none("rule", "This stays attached to its parent, so it can't be undone.", {
        isMine: true,
        withinWindow: true,
        seq: latest.seq,
        until,
      });
  }

  const anchor = latest.wasAnchorDay !== undefined ? { anchorDay: latest.wasAnchorDay } : {};
  if (latest.op === "edit") {
    if (kind.d.posted)
      return none("posted", `A posted ${oneLower} can't be edited.`, {
        isMine: true,
        withinWindow: true,
        seq: latest.seq,
        until,
      });
    const restore: Record<string, unknown> = {};
    for (const name of changedFieldNames) {
      if (kind.fields[name]!.d.auto) continue;
      restore[name] = latest.was[name] ?? null;
    }
    if (Object.keys(restore).length === 0)
      return none("nothing", "There is nothing to undo.", {
        isMine: true,
        withinWindow: true,
        seq: latest.seq,
        until,
      });
    return {
      ok: true,
      commands: [{ do: "edit", id: row.id, rev: row.rev, with: restore, ...anchor }],
      say: "Undid last change.",
      seq: latest.seq,
      until,
    };
  }

  // latest.op === "move"
  const wasStage = typeof latest.was.stage === "string" ? latest.was.stage : undefined;
  const nowStage =
    row.stage ?? (typeof latest.became.stage === "string" ? latest.became.stage : undefined);
  if (wasStage === undefined || nowStage === undefined)
    return none("rule", "This move can't be undone.", {
      isMine: true,
      withinWindow: true,
      seq: latest.seq,
      until,
    });

  const fromLabel = stageLabel(kind, wasStage);
  const toLabel = stageLabel(kind, nowStage);
  const candidates = Object.entries(kind.d.moves ?? {}).filter(
    ([, move]) => move.from.includes(nowStage) && move.to === wasStage,
  );
  if (candidates.length === 0)
    return none("rule", `Once moved to ${toLabel}, this can't go back to ${fromLabel}.`, {
      isMine: true,
      withinWindow: true,
      seq: latest.seq,
      until,
    });

  // A move that asks for something they can't fill isn't theirs, and naming what it asks would tell.
  const permitted = candidates.filter(
    ([moveId, move]) =>
      rights.mayWith(row, moveId) &&
      (move.asks ?? []).every(
        (asked) => (who.owner || asked in row.cells) && rights.fills(kind.name, moveId, asked),
      ),
  );
  if (permitted.length === 0)
    return none("not_allowed", `You don't have permission to move this back to ${fromLabel}.`, {
      ownerCan: true,
      isMine: true,
      withinWindow: true,
      seq: latest.seq,
      until,
    });

  // Prefer a move that needs no extra fields and isn't gated by a tap flag.
  const sorted = permitted.toSorted(([, a], [, b]) => {
    const aScore = (a.asks?.length ?? 0) * 2 + (a.tap ? 1 : 0);
    const bScore = (b.asks?.length ?? 0) * 2 + (b.tap ? 1 : 0);
    return aScore - bScore;
  });

  const [backMoveId, backMove] = sorted[0]!;
  const moveWith: Record<string, unknown> = {};
  for (const asked of backMove.asks ?? []) {
    const prior = asked in latest.was ? latest.was[asked] : row.cells[asked];
    if (prior === null || prior === undefined) {
      return none("rule", `Moving back to ${fromLabel} needs ${fieldLabel(kind, asked)} first.`, {
        isMine: true,
        withinWindow: true,
        seq: latest.seq,
        until,
      });
    }
    moveWith[asked] = prior;
  }

  const setByBack = new Set((kind.sets[backMoveId] ?? []).map((one) => one.name));
  const askedByBack = new Set(backMove.asks ?? []);
  const restore: Record<string, unknown> = {};
  for (const name of changedFieldNames) {
    if (askedByBack.has(name) || setByBack.has(name) || kind.fields[name]!.d.auto) continue;
    restore[name] = latest.was[name] ?? null;
  }

  const hasRestore = Object.keys(restore).length > 0;
  const commands: Array<Cmd> = [
    {
      do: "move",
      id: row.id,
      rev: row.rev,
      by: backMoveId,
      ...(Object.keys(moveWith).length > 0 ? { with: moveWith } : {}),
      ...(hasRestore ? {} : anchor),
    },
    ...(hasRestore ? [{ do: "edit" as const, id: row.id, with: restore, ...anchor }] : []),
  ];

  return {
    ok: true,
    commands,
    say: `Moved back to ${fromLabel}.`,
    seq: latest.seq,
    until,
  };
};
