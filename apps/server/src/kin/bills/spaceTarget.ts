import { KinChatError, type KinOrgId, KinPersonId, type KinSignedMoney } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { parse } from "yaml";

import type { PersonIdentity } from "../chat/KinIdentity.ts";
import { ownerLevel } from "../people/KinAccess.ts";
import type { C, CKind } from "../spaceEngine/lang.ts";
import { SpaceRecords } from "../spaceEngine/service/SpaceRecords.ts";
import type { Cmd, RawRow, Source, Who } from "../spaceEngine/types.ts";
import { fold } from "../work/nameMatch.ts";

/**
 * Discovers whichever Space kind declares `takes.bills` and reads/writes bill records strictly
 * through `SpaceRecords` as the acting person. Knows no Space or kind name.
 */
export type BillTarget = {
  readonly space: string;
  readonly spaceName: string;
  readonly kind: string;
  readonly cur: string;
  readonly amountField: string;
  readonly dayField: string;
  readonly fromField: string;
  readonly titleField: string | undefined;
  readonly fileField: { readonly name: string; readonly many: boolean } | undefined;
  readonly taxField: string | undefined;
  readonly categoryField:
    | { readonly name: string; readonly choices: ReadonlyArray<string> }
    | undefined;
  readonly dueField: string | undefined;
  readonly payerField: string | undefined;
  readonly paybackField: { readonly name: string; readonly owed: string } | undefined;
  readonly notesField: string | undefined;
  readonly ownerField: string | undefined;
  readonly voidMove: string | undefined;
  readonly voidStage: string | undefined;
};

export type BillTargetState =
  | { readonly _tag: "ready"; readonly target: BillTarget }
  | { readonly _tag: "paused"; readonly spaceName: string }
  | { readonly _tag: "none" };

export type BillRecordBrief = {
  readonly recordId: string;
  readonly key: string;
  readonly rev: number;
  readonly title: string;
  readonly stage: string | null;
  readonly voided: boolean;
  readonly minor: number | null;
  readonly currency: string | null;
  readonly day: string | null;
  readonly category: string | null;
  readonly vendor: string | null;
  readonly tax: KinSignedMoney | null;
};

export const NO_BILL_SPACE = "No Space is set up to take bills yet.";
export const NO_ROOM_FOR_BILL_PAYER = "This Space has no field for who paid.";

const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const notAllowed = (message: string) => new KinChatError({ reason: "not_allowed", message });

export const pausedMessage = (spaceName: string) =>
  `${spaceName} is paused, so bills can't be added until an owner turns it back on.`;

const spaceNameOf = (sources: ReadonlyArray<Source>, space: string): string => {
  const source = sources.find((one) => one.space === space);
  if (source === undefined) return space;
  try {
    const parsed = parse(source.body) as { readonly name?: unknown } | null;
    if (typeof parsed?.name === "string" && parsed.name.trim() !== "") return parsed.name.trim();
  } catch {
    // Fall back to space id if YAML header cannot be parsed.
  }
  return space;
};

const targetFromKind = (kind: CKind, sources: ReadonlyArray<Source>): BillTarget | undefined => {
  const map = kind.d.takes?.bills;
  if (!map) return undefined;
  const field = (slot: string) => {
    const name = map[slot];
    return name === undefined ? undefined : kind.fields[name];
  };
  const amount = field("amount");
  const day = field("day");
  const from = field("from");
  if (amount?.ty.t !== "money" || day?.ty.t !== "date" || from?.ty.t !== "text") return undefined;

  const titleName = map.title ?? kind.d.title;
  const titleField =
    titleName !== undefined && kind.fields[titleName]?.ty.t === "text" ? titleName : undefined;
  const file = field("file");
  const fileField =
    file?.ty.t === "file"
      ? { name: file.name, many: false }
      : file?.ty.t === "files"
        ? { name: file.name, many: true }
        : undefined;
  const tax = field("tax");
  const taxField = tax?.ty.t === "money" ? tax.name : undefined;
  const category = field("category");
  const categoryField =
    category?.ty.t === "choice" ? { name: category.name, choices: category.ty.of } : undefined;
  const due = field("due");
  const dueField = due?.ty.t === "date" ? due.name : undefined;
  const payer = field("payer");
  const payerField = payer?.ty.t === "person" ? payer.name : undefined;
  const payback = field("payback");
  const paybackField =
    payback?.ty.t === "choice" && payback.ty.of.length > 0
      ? {
          name: payback.name,
          owed: payback.ty.of.includes("owed") ? "owed" : payback.ty.of[0]!,
        }
      : undefined;
  const notes = field("notes");
  const notesField = notes?.ty.t === "text" ? notes.name : undefined;
  const owner = field("owner");
  const ownerField = owner?.ty.t === "person" ? owner.name : undefined;

  const moves = kind.d.moves ?? {};
  const declaredVoid = map.void_move;
  const voidMove =
    declaredVoid !== undefined && declaredVoid in moves
      ? declaredVoid
      : Object.entries(moves).find(([, move]) => move.to === "void")?.[0];
  const voidStage = voidMove !== undefined ? moves[voidMove]?.to : undefined;

  return {
    space: kind.space,
    spaceName: spaceNameOf(sources, kind.space),
    kind: kind.name,
    cur: kind.cur,
    amountField: amount.name,
    dayField: day.name,
    fromField: from.name,
    titleField,
    fileField,
    taxField,
    categoryField,
    dueField,
    payerField,
    paybackField,
    notesField,
    ownerField,
    voidMove,
    voidStage,
  };
};

export const findBillTarget = Effect.fn("KinBills.findBillTarget")(function* (orgId: KinOrgId) {
  const store = yield* SpaceRecords;
  const company = yield* store.company(orgId);
  const kinds = Object.values(company.c.kinds).toSorted(
    (a, b) => a.space.localeCompare(b.space) || a.name.localeCompare(b.name),
  );
  let pausedName: string | undefined;
  for (const kind of kinds) {
    const target = targetFromKind(kind, company.sources);
    if (target === undefined) continue;
    if (company.paused.has(kind.space)) {
      pausedName ??= target.spaceName;
      continue;
    }
    return { _tag: "ready", target } satisfies BillTargetState;
  }
  if (pausedName !== undefined)
    return { _tag: "paused", spaceName: pausedName } satisfies BillTargetState;
  return { _tag: "none" } satisfies BillTargetState;
});

export const requireBillTarget = Effect.fn("KinBills.requireBillTarget")(function* (
  orgId: KinOrgId,
) {
  const found = yield* findBillTarget(orgId);
  if (found._tag === "none") return yield* invalid(NO_BILL_SPACE);
  if (found._tag === "paused") return yield* invalid(pausedMessage(found.spaceName));
  return found.target;
});

export const whoFor = Effect.fn("KinBills.whoFor")(function* (orgId: KinOrgId, personId: string) {
  const store = yield* SpaceRecords;
  const owner = yield* ownerLevel(orgId, KinPersonId.make(personId));
  return yield* store.who(orgId, { id: personId, owner });
});

export const canAddToKind = (c: C, who: Who, kind: string): boolean => {
  if (who.owner) return true;
  return who.roles.some((role) => c.roles[role]?.[kind]?.do.has("add") === true);
};

export const requireBillPerson = Effect.fn("KinBills.requireBillPerson")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
) {
  const person = people.find((candidate) => candidate.orgId === orgId);
  if (person === undefined) return yield* notAllowed("You can't add bills here.");
  const store = yield* SpaceRecords;
  const owner = yield* ownerLevel(orgId, person.personId);
  const who = yield* store.who(orgId, { id: person.personId, owner });
  if (owner) return { person, who };
  const company = yield* store.company(orgId);
  const found = yield* findBillTarget(orgId);
  if (found._tag === "ready" && canAddToKind(company.c, who, found.target.kind))
    return { person, who };
  return yield* notAllowed(
    found._tag === "ready"
      ? `You can't add bills to ${found.target.spaceName}.`
      : "You can't add bills here.",
  );
});

export const checkBillCurrency = (
  target: BillTarget,
  currency: string,
  home: string,
): string | undefined => {
  if (target.cur === "@") return undefined;
  if (target.cur === "home" && currency !== home)
    return `${target.spaceName} only keeps amounts in ${home}, not ${currency}.`;
  return undefined;
};

export const billCategories = Effect.fn("KinBills.billCategories")(function* (orgId: KinOrgId) {
  const store = yield* Effect.serviceOption(SpaceRecords);
  if (Option.isNone(store)) return [];
  const found = yield* findBillTarget(orgId).pipe(Effect.provideService(SpaceRecords, store.value));
  return found._tag === "ready" ? (found.target.categoryField?.choices ?? []) : [];
});

const textCell = (row: RawRow, field: string | undefined): string | null => {
  if (field === undefined) return null;
  const value = row.cells[field];
  return typeof value === "string" ? value : null;
};

const moneyCell = (row: RawRow, field: string | undefined): number | null => {
  if (field === undefined) return null;
  const value = row.cells[field];
  return typeof value === "number" ? value : null;
};

const toBrief = (row: RawRow, target: BillTarget): BillRecordBrief => {
  const minor = moneyCell(row, target.amountField);
  const taxMinor = moneyCell(row, target.taxField);
  const vendor = textCell(row, target.fromField);
  const title = textCell(row, target.titleField) ?? vendor ?? row.id;
  const day = textCell(row, target.dayField);
  const category = textCell(row, target.categoryField?.name);
  const voided = target.voidStage !== undefined && row.stage === target.voidStage;
  return {
    recordId: row.id,
    key: row.id,
    rev: row.rev,
    title,
    stage: row.stage,
    voided,
    minor,
    currency: row.currency,
    day: day === null ? null : day.slice(0, 10),
    category,
    vendor,
    tax:
      taxMinor !== null && row.currency !== null
        ? { minor: taxMinor, currency: row.currency }
        : null,
  };
};

export const readSpaceRecords = Effect.fn("KinBills.readSpaceRecords")(function* (
  orgId: KinOrgId,
  who: Who,
  target: BillTarget | undefined,
  ids: ReadonlyArray<string>,
) {
  const result = new Map<string, BillRecordBrief>();
  if (target === undefined || ids.length === 0) return result;
  const store = yield* SpaceRecords;
  const unique = [...new Set(ids.filter((id) => !id.startsWith("bill:") && id.includes(":")))];
  for (const id of unique) {
    const row = yield* store.record(orgId, who, id);
    if (row !== undefined) result.set(id, toBrief(row, target));
  }
  return result;
});

export const largestInBillTarget = Effect.fn("KinBills.largestInBillTarget")(function* (
  orgId: KinOrgId,
  who: Who,
  target: BillTarget,
  currency: string,
) {
  const store = yield* SpaceRecords;
  let cursor: string | undefined;
  let pages = 0;
  while (pages < 5) {
    const answer = yield* store.list(orgId, who, {
      kind: target.kind,
      sort: { name: target.amountField, down: true },
      size: 200,
      ...(cursor === undefined ? {} : { cursor }),
    });
    if (answer === undefined) return 0n;
    for (const row of answer.rows) {
      const brief = toBrief(row, target);
      if (brief.voided || brief.currency !== currency || brief.minor === null) continue;
      if (brief.minor > 0) return BigInt(brief.minor);
      return 0n;
    }
    if (answer.next === undefined) return 0n;
    cursor = answer.next;
    pages++;
  }
  return 0n;
});

export const sameInSpace = Effect.fn("KinBills.sameInSpace")(function* (
  orgId: KinOrgId,
  who: Who,
  target: BillTarget,
  vendor: string,
  day: string,
  money: { readonly minor: number; readonly currency: string },
) {
  const payee = fold(vendor);
  if (payee === "") return [] as ReadonlyArray<BillRecordBrief>;
  const store = yield* SpaceRecords;
  const matches: Array<BillRecordBrief> = [];
  let cursor: string | undefined;
  let pages = 0;
  while (pages < 10) {
    const answer = yield* store.list(orgId, who, {
      kind: target.kind,
      filters: [{ name: target.amountField, is: [money.minor] }],
      size: 200,
      ...(cursor === undefined ? {} : { cursor }),
    });
    if (answer === undefined) break;
    for (const row of answer.rows) {
      const brief = toBrief(row, target);
      if (brief.voided) continue;
      if (brief.currency !== money.currency) continue;
      if (brief.day !== day) continue;
      const candidatePayee = brief.vendor !== null ? fold(brief.vendor) : fold(brief.title);
      if (candidatePayee === payee) matches.push(brief);
    }
    if (answer.next === undefined) break;
    cursor = answer.next;
    pages++;
  }
  return matches;
});

export const createBillRecord = Effect.fn("KinBills.createBillRecord")(function* (
  orgId: KinOrgId,
  who: Who,
  target: BillTarget,
  input: {
    readonly requestId: string;
    readonly via: string;
    readonly title: string;
    readonly vendor: string;
    readonly day: string;
    readonly due?: string | undefined;
    readonly money: { readonly minor: number; readonly currency: string };
    readonly tax?: { readonly minor: number; readonly currency: string } | undefined;
    readonly category?: string | undefined;
    readonly attachmentId: string;
    readonly paidBy?: string | undefined;
    readonly notes?: string | undefined;
    readonly ownerId?: string | undefined;
    readonly notSameAs?: ReadonlyArray<string> | undefined;
  },
) {
  const store = yield* SpaceRecords;
  const fields: Record<string, unknown> = {
    ...(target.cur === "@" ? { currency: input.money.currency } : {}),
    [target.amountField]: { minor: input.money.minor, currency: input.money.currency },
    [target.dayField]: input.day,
    [target.fromField]: input.vendor,
  };
  if (target.titleField !== undefined && target.titleField !== target.fromField)
    fields[target.titleField] = input.title;
  if (target.fileField !== undefined)
    fields[target.fileField.name] = target.fileField.many
      ? [input.attachmentId]
      : input.attachmentId;
  if (target.taxField !== undefined && input.tax !== undefined)
    fields[target.taxField] = { minor: input.tax.minor, currency: input.tax.currency };
  if (target.categoryField !== undefined && input.category !== undefined)
    fields[target.categoryField.name] = input.category;
  if (target.dueField !== undefined && input.due !== undefined) fields[target.dueField] = input.due;
  if (input.paidBy !== undefined) {
    if (target.payerField === undefined) return yield* invalid(NO_ROOM_FOR_BILL_PAYER);
    fields[target.payerField] = input.paidBy;
    if (target.paybackField !== undefined)
      fields[target.paybackField.name] = target.paybackField.owed;
  }
  if (target.notesField !== undefined && input.notes !== undefined)
    fields[target.notesField] = input.notes;
  if (target.ownerField !== undefined && input.ownerId !== undefined)
    fields[target.ownerField] = input.ownerId;

  const command: Cmd = {
    do: "add",
    kind: target.kind,
    with: fields,
    ...(input.notSameAs === undefined ? {} : { notSameAs: input.notSameAs }),
  };
  const outcome = yield* store.act(orgId, who, {
    requestId: input.requestId,
    via: input.via,
    commands: [command],
  });
  if ("ok" in outcome) {
    const wrote = outcome.wrote[0]!;
    return { recordId: wrote.id, rev: wrote.rev };
  }
  if ("ask" in outcome) {
    // Caller already handles duplicates; if the kind also has `same`, retry once bypassing `same`.
    const forced = yield* store.act(orgId, who, {
      requestId: `${input.requestId}:confirmed`,
      via: input.via,
      commands: [{ ...command, notSameAs: outcome.ask }],
    });
    if ("ok" in forced) {
      const wrote = forced.wrote[0]!;
      return { recordId: wrote.id, rev: wrote.rev };
    }
    if ("no" in forced) return yield* mapRefusal(target, forced);
    return yield* invalid("This bill looks like one already recorded.");
  }
  return yield* mapRefusal(target, outcome);
});

const mapRefusal = (
  target: BillTarget,
  outcome: { readonly no: string; readonly rule: string },
) => {
  if (outcome.rule === "role")
    return Effect.fail(notAllowed(`You can't add bills to ${target.spaceName}.`));
  if (outcome.rule === "paused") return Effect.fail(invalid(pausedMessage(target.spaceName)));
  return Effect.fail(invalid(outcome.no));
};

export const canVoidBillRecord = Effect.fn("KinBills.canVoidBillRecord")(function* (
  orgId: KinOrgId,
  who: Who,
  target: BillTarget,
  record: { readonly recordId: string; readonly rev: number },
) {
  if (target.voidMove === undefined) return false;
  const store = yield* SpaceRecords;
  const outcome = yield* store.act(orgId, who, {
    requestId: `dry:void:${record.recordId}:${record.rev}`,
    via: "bills.check",
    dry: true,
    commands: [{ do: "move", id: record.recordId, rev: record.rev, by: target.voidMove }],
  });
  return "ok" in outcome;
});

export const voidBillRecord = Effect.fn("KinBills.voidBillRecord")(function* (
  orgId: KinOrgId,
  who: Who,
  target: BillTarget,
  record: { readonly recordId: string; readonly rev: number },
  requestId: string,
  via: string,
) {
  if (target.voidMove === undefined)
    return yield* invalid(`Records in ${target.spaceName} can't be voided here.`);
  const store = yield* SpaceRecords;
  const outcome = yield* store.act(orgId, who, {
    requestId,
    via,
    commands: [{ do: "move", id: record.recordId, rev: record.rev, by: target.voidMove }],
  });
  if ("ok" in outcome) return;
  if ("no" in outcome) return yield* mapRefusal(target, outcome);
  return yield* invalid("The recorded bill couldn't be voided.");
});
