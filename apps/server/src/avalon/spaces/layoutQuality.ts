import * as NodeUtil from "node:util";
import {
  AVALON_SPACE_COMMANDS,
  AVALON_SPACE_NATIVE_SLOTS,
  AVALON_SPACE_SLOTS,
  avalonSpaceBlocks,
  avalonSpaceComposeHome,
  avalonSpaceIsCommand,
  type AvalonSpaceBlock,
  type AvalonSpaceBody,
  type AvalonSpaceCommand,
  type AvalonSpaceFigure,
  type AvalonSpaceList,
  type AvalonSpaceListBlock,
  type AvalonSpaceOpInput,
  type AvalonSpacePage,
  type AvalonSpaceProblem,
  type AvalonSpaceRegister,
  type AvalonSpaceSlot,
  type AvalonSpaceSource,
  type AvalonSpaceWhere,
} from "@t3tools/contracts";

import { AVALON_SPACE_PRESETS } from "./presets.ts";

/**
 * Pure Chief layout quality rules. Checked against the whole candidate layout before saving so
 * Spaces open with work and figures first, put the main add first with few secondary commands,
 * keep adds related to the work shown, use human-readable titles, reject newly introduced
 * structural duplicates on a page, and build button-only pages only via `controlsOnly: true`.
 */

export interface ChiefLayoutQualityInput {
  /** Layout before ops were applied (`blankSpace` on create/blank, else `composeHome(space, now.body)`). */
  readonly before: AvalonSpaceBody;
  /** Candidate layout produced by `applyOps` (the layout that would be saved). */
  readonly after: AvalonSpaceBody;
  /** Ops sent in this `shape` call. */
  readonly ops: ReadonlyArray<AvalonSpaceOpInput>;
  /** True when creating a new Space (`authoring.create !== undefined`). */
  readonly creating: boolean;
  /** True when rebuilding from blank (`authoring.blank === true`). */
  readonly blank: boolean;
  /** True only when the Chief explicitly passed `controlsOnly: true` for a button-only page. */
  readonly controlsOnly?: boolean;
}

type Domain = "work" | "projects" | "clients" | "deals" | "money" | AvalonSpaceRegister;

const MAX_COMMANDS_PER_PAGE = 4;

const PRIMARY_COMMANDS: ReadonlySet<string> = new Set<AvalonSpaceCommand>([
  "newTask",
  "newProject",
  "newClient",
  "newProspect",
  "newDeal",
  "newInvoice",
  "newExpense",
  "newReceipt",
]);

const SETUP_SLOTS: ReadonlySet<string> = new Set(["bankAlerts", "bankStatement"]);

const PRIMARY_WORK_SLOTS: ReadonlySet<string> = new Set([
  "taskQueue",
  "projectList",
  "clientDirectory",
  "moneyLedgers",
  "moneyOwed",
  "moneyLook",
  "moneyBank",
  "closedDeals",
]);

const COMMANDS_BY_DOMAIN: Readonly<Record<string, ReadonlyArray<AvalonSpaceCommand>>> = {
  work: ["newTask"],
  projects: ["newProject"],
  clients: ["newClient", "newProspect", "importClients"],
  deals: ["newDeal"],
  money: [
    "newInvoice",
    "newExpense",
    "newReceipt",
    "addBills",
    "exchangeRates",
    "moneyDates",
    "moneySubscriptions",
    "moneyBills",
    "moneyMonth",
    "moneyOutlook",
    "moneyReports",
    "moneyInvoices",
    "moneyQuotes",
    "moneyGoals",
  ],
};

const NON_COMMAND_SLOTS_BY_DOMAIN: Readonly<Record<string, ReadonlyArray<string>>> = {
  work: ["taskQueue"],
  projects: ["projectList"],
  clients: ["clientDirectory"],
  deals: ["deal", "closedDeals", "dealFigures", "dealConcerns", "dealFilters"],
  money: [
    "moneyActions",
    "moneyLedgers",
    "moneyOwed",
    "moneyLook",
    "moneyBank",
    "moneyRecent",
    "moneyPartners",
    "moneyFolds",
    "bankAlerts",
    "bankStatement",
  ],
};

const SLOT_DOMAIN: ReadonlyMap<string, Domain> = new Map(
  (
    [
      ...Object.entries(COMMANDS_BY_DOMAIN),
      ...Object.entries(NON_COMMAND_SLOTS_BY_DOMAIN),
    ] as ReadonlyArray<readonly [Domain, ReadonlyArray<string>]>
  ).flatMap(([domain, slots]) => slots.map((slot) => [slot, domain] as const)),
);

const NON_WORK_SLOTS: ReadonlySet<string> = new Set([
  ...SETUP_SLOTS,
  "dealFilters",
  "moneyActions",
]);

const WORK_SLOTS: ReadonlySet<string> = new Set(
  Object.values(NON_COMMAND_SLOTS_BY_DOMAIN)
    .flat()
    .filter((slot) => !NON_WORK_SLOTS.has(slot)),
);

const UNIQUE_PAGE_SLOTS: ReadonlySet<string> = new Set([...WORK_SLOTS, "dealFilters"]);

const KNOWN_SLOT_IDS: ReadonlySet<string> = new Set(AVALON_SPACE_SLOTS);
const RAW_TECHNICAL_WORDS: ReadonlySet<string> = new Set([
  "work",
  "deals",
  "clients",
  "projects",
  "invoices",
  "home",
  "entries",
  "figures",
  "actions",
  "add",
  "queue",
  "list",
  "board",
  "table",
  "rows",
  "chart",
  "slot",
  "container",
]);

const KEBAB_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/;
const CAMEL_ID = /^[a-z][a-z0-9]*[A-Z][a-zA-Z0-9]*$/;
const INTERNAL_PREFIX = /^(?:list:|mine-|team-|person:|agent:|xSpace)/;

const domainOfList = (list: AvalonSpaceList): Domain => (list === "invoices" ? "money" : list);

const domainOfSlot = (slot: string): Domain | null => SLOT_DOMAIN.get(slot) ?? null;

const domainLabel = (domain: Domain): string => (domain === "work" ? "tasks" : domain);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const visibleChildren = (blocks: ReadonlyArray<AvalonSpaceBlock>) =>
  blocks.filter((block) => block.hidden !== true);

const visibleBlocks = (blocks: ReadonlyArray<AvalonSpaceBlock>): Array<AvalonSpaceBlock> =>
  blocks.flatMap((block) =>
    block.hidden === true
      ? []
      : block.type === "container"
        ? [block, ...visibleBlocks(block.blocks)]
        : [block],
  );

const visibleLeaves = (blocks: ReadonlyArray<AvalonSpaceBlock>): Array<AvalonSpaceBlock> =>
  visibleBlocks(blocks).filter((block) => block.type !== "container");

const isWorkLeaf = (block: AvalonSpaceBlock): boolean =>
  block.hidden !== true &&
  (block.type === "list" ||
    block.type === "figure" ||
    block.type === "chart" ||
    block.type === "record" ||
    (block.type === "slot" && WORK_SLOTS.has(block.slot)));

const isCommandLeaf = (block: AvalonSpaceBlock): boolean =>
  block.hidden !== true &&
  (block.type === "actions" ||
    (block.type === "slot" && (avalonSpaceIsCommand(block.slot) || block.slot === "moneyActions")));

const isSetupLeaf = (block: AvalonSpaceBlock): boolean =>
  block.hidden !== true && block.type === "slot" && SETUP_SLOTS.has(block.slot);

const hasWorkOrFigure = (block: AvalonSpaceBlock): boolean =>
  visibleLeaves([block]).some(isWorkLeaf);

const hasVisibleCommand = (block: AvalonSpaceBlock): boolean =>
  visibleLeaves([block]).some(isCommandLeaf);

const visibleCommandLeafIds = (block: AvalonSpaceBlock): Array<string> =>
  visibleLeaves([block])
    .filter(isCommandLeaf)
    .map((leaf) => leaf.id);

const canonicalWhereClause = (clause: AvalonSpaceWhere): string => {
  if (clause.op === "empty" || clause.op === "set") {
    return JSON.stringify([clause.field, clause.op]);
  }
  if (clause.op === "in") {
    const values = Array.isArray(clause.value)
      ? [...new Set(clause.value)].sort()
      : clause.value === undefined
        ? []
        : [clause.value];
    if (values.length === 1 && values[0] !== "$param.key") {
      return JSON.stringify([clause.field, "is", values[0]]);
    }
    return JSON.stringify([clause.field, "in", values]);
  }
  if (clause.op === "has" && typeof clause.value === "string") {
    const value =
      clause.value === "me" || clause.value === "$param.key"
        ? clause.value
        : clause.value.toLowerCase();
    return JSON.stringify([clause.field, "has", value]);
  }
  return JSON.stringify([clause.field, clause.op, clause.value ?? null]);
};

const sourceScopeKey = (source: AvalonSpaceSource): string => {
  const where = [...new Set((source.where ?? []).map(canonicalWhereClause))].sort();
  const srcParams = source.params;
  const params =
    srcParams === undefined
      ? []
      : (["anchor", "asOf", "scenario", "since"] as const).flatMap((key) =>
          srcParams[key] === undefined ? [] : ([[key, srcParams[key]]] as const),
        );
  return JSON.stringify([source.list, params, where]);
};

const figureMetricKey = (block: AvalonSpaceFigure): string =>
  JSON.stringify([
    sourceScopeKey(block.source),
    block.agg.op,
    block.agg.op === "sum" ? block.agg.field : null,
    block.groupBy ?? null,
  ]);

const figureMetricLabel = (block: AvalonSpaceFigure): string => {
  const agg =
    block.agg.op === "count"
      ? `count of ${block.source.list}`
      : `sum of ${block.agg.field} on ${block.source.list}`;
  return block.groupBy === undefined ? agg : `${agg} grouped by ${block.groupBy}`;
};

const isSingleSetupPage = (page: AvalonSpacePage): boolean => {
  const leaves = visibleLeaves(page.blocks);
  return leaves.length === 1 && isSetupLeaf(leaves[0]!);
};

interface CommandEntry {
  readonly blockId: string;
  readonly label: string;
  readonly slot?: AvalonSpaceCommand;
  readonly domain: Domain;
  readonly isSecondary: boolean;
}

const pageCommands = (page: AvalonSpacePage): Array<CommandEntry> => {
  const out: Array<CommandEntry> = [];
  for (const leaf of visibleLeaves(page.blocks)) {
    if (leaf.type === "slot" && avalonSpaceIsCommand(leaf.slot)) {
      const domain = domainOfSlot(leaf.slot);
      if (domain === null) continue;
      out.push({
        blockId: leaf.id,
        label: AVALON_SPACE_COMMANDS[leaf.slot],
        slot: leaf.slot,
        domain,
        isSecondary: !PRIMARY_COMMANDS.has(leaf.slot),
      });
    } else if (leaf.type === "slot" && leaf.slot === "moneyActions") {
      out.push({
        blockId: leaf.id,
        label: AVALON_SPACE_NATIVE_SLOTS.moneyActions,
        domain: "money",
        isSecondary: false,
      });
    } else if (leaf.type === "actions") {
      for (const item of leaf.items) {
        out.push({
          blockId: leaf.id,
          label: item.label,
          domain: domainOfList(item.list),
          isSecondary: false,
        });
      }
    }
  }
  return out;
};

const pageWorkInfo = (page: AvalonSpacePage) => {
  const domains: Array<Domain> = [];
  let primaryDomain: Domain | undefined;
  let fallbackDomain: Domain | undefined;
  const pushDomain = (domain: Domain | null, primary: boolean) => {
    if (domain === null) return;
    if (!domains.includes(domain)) domains.push(domain);
    if (primary && primaryDomain === undefined) primaryDomain = domain;
    if (fallbackDomain === undefined) fallbackDomain = domain;
  };
  for (const leaf of visibleLeaves(page.blocks)) {
    if (leaf.type === "list") {
      pushDomain(domainOfList(leaf.source.list), true);
    } else if (leaf.type === "figure" || leaf.type === "chart") {
      pushDomain(domainOfList(leaf.source.list), false);
    } else if (leaf.type === "record") {
      pushDomain(domainOfList(leaf.list), true);
    } else if (leaf.type === "slot" && WORK_SLOTS.has(leaf.slot)) {
      pushDomain(domainOfSlot(leaf.slot), PRIMARY_WORK_SLOTS.has(leaf.slot));
    }
  }
  return { domains, primaryDomain: primaryDomain ?? fallbackDomain };
};

export function isIdLikeTitle(title: string, ownId?: string): boolean {
  const trimmed = title.trim();
  if (trimmed === "") return true;
  if (KNOWN_SLOT_IDS.has(trimmed)) return true;
  if (INTERNAL_PREFIX.test(trimmed)) return true;
  if (trimmed.includes("_")) return true;
  if (KEBAB_ID.test(trimmed)) return true;
  if (CAMEL_ID.test(trimmed)) return true;
  if (ownId !== undefined && trimmed === ownId && /^[a-z]/.test(trimmed)) return true;
  if (RAW_TECHNICAL_WORDS.has(trimmed)) return true;
  return false;
}

export function humanizeTitle(raw: string): string {
  if (Object.hasOwn(AVALON_SPACE_COMMANDS, raw))
    return AVALON_SPACE_COMMANDS[raw as AvalonSpaceCommand];
  if (Object.hasOwn(AVALON_SPACE_NATIVE_SLOTS, raw))
    return AVALON_SPACE_NATIVE_SLOTS[raw as keyof typeof AVALON_SPACE_NATIVE_SLOTS];
  const stripped = raw.trim().replace(/^(?:list:|person:|agent:|mine-|team-)/, "");
  const words = stripped
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!words) return "Overview";
  return words[0]!.toUpperCase() + words.slice(1).toLowerCase();
}

const STARTER_PAGES: ReadonlyArray<ReadonlyArray<AvalonSpacePage>> = Object.entries(
  AVALON_SPACE_PRESETS,
).flatMap(([id, body]) => [body.pages, avalonSpaceComposeHome(id, body).pages]);

const isStarterRebuild = (body: AvalonSpaceBody): boolean =>
  STARTER_PAGES.some((pages) => NodeUtil.isDeepStrictEqual(body.pages, pages));

const rawPartIds = (part: unknown): Array<string> => {
  if (!isObject(part)) return [];
  const ids: Array<string> = [];
  if (typeof part.id === "string") ids.push(part.id);
  if (part.type === "container" && Array.isArray(part.blocks)) {
    for (const child of part.blocks) ids.push(...rawPartIds(child));
  }
  return ids;
};

const inspectOps = (ops: ReadonlyArray<AvalonSpaceOpInput>) => {
  const atById = new Map<string, string>();
  const opById = new Map<string, AvalonSpaceOpInput>();
  const touchedTitles = new Set<string>();
  const addedPages = new Set<string>();
  let nameOp: { readonly at: string; readonly op: AvalonSpaceOpInput } | undefined;

  for (const [index, op] of ops.entries()) {
    const at = `ops[${index}]`;
    switch (op.op) {
      case "name":
        nameOp = { at, op };
        break;
      case "page.add":
        if (isObject(op.page) && typeof op.page.id === "string") {
          atById.set(op.page.id, at);
          opById.set(op.page.id, op);
          addedPages.add(op.page.id);
          touchedTitles.add(op.page.id);
        }
        break;
      case "page.set":
        if (typeof op.page === "string") {
          atById.set(op.page, at);
          opById.set(op.page, op);
          if ("title" in op && op.title !== undefined) touchedTitles.add(op.page);
        }
        break;
      case "add":
        if (isObject(op.part)) {
          for (const id of rawPartIds(op.part)) {
            atById.set(id, at);
            opById.set(id, op);
            touchedTitles.add(id);
          }
        }
        break;
      case "set":
        if (typeof op.part === "string" && isObject(op.props)) {
          atById.set(op.part, at);
          opById.set(op.part, op);
          if ("title" in op.props || "items" in op.props) touchedTitles.add(op.part);
        }
        break;
      case "move":
        if (typeof op.part === "string") {
          atById.set(op.part, at);
          opById.set(op.part, op);
        }
        break;
    }
  }
  return { atById, opById, touchedTitles, addedPages, nameOp };
};

const indexParents = (body: AvalonSpaceBody) => {
  const parentOf = new Map<string, string>();
  const directChildren = new Map<string, Set<string>>();
  const visit = (placeId: string, blocks: ReadonlyArray<AvalonSpaceBlock>) => {
    const children = new Set<string>();
    directChildren.set(placeId, children);
    for (const block of blocks) {
      children.add(block.id);
      parentOf.set(block.id, placeId);
      if (block.type === "container") visit(block.id, block.blocks);
    }
  };
  for (const page of body.pages) visit(page.id, page.blocks);
  return { parentOf, directChildren };
};

const isAncestorOf = (
  parentOf: ReadonlyMap<string, string>,
  ancestorId: string,
  nodeId: string,
): boolean => {
  let cursor: string | undefined = nodeId;
  while (cursor !== undefined) {
    if (cursor === ancestorId) return true;
    cursor = parentOf.get(cursor);
  }
  return false;
};

interface MisplacedCommand {
  readonly cmd: AvalonSpaceBlock;
  readonly firstWork: AvalonSpaceBlock;
  readonly lastWork: AvalonSpaceBlock;
  readonly parentId: string;
}

const findMisplacedInFlow = (
  parentId: string,
  flow: ReadonlyArray<AvalonSpaceBlock>,
): Array<MisplacedCommand> => {
  const out: Array<MisplacedCommand> = [];
  const firstWorkIndex = flow.findIndex(hasWorkOrFigure);
  if (firstWorkIndex <= 0) return out;
  const firstWork = flow[firstWorkIndex]!;
  let lastWork = firstWork;
  for (const block of flow) if (hasWorkOrFigure(block)) lastWork = block;
  for (let i = 0; i < firstWorkIndex; i += 1) {
    const candidate = flow[i]!;
    if (hasVisibleCommand(candidate)) {
      out.push({ cmd: candidate, firstWork, lastWork, parentId });
    }
  }
  return out;
};

const findCommandsBeforeWork = (page: AvalonSpacePage): Array<MisplacedCommand> => {
  const out: Array<MisplacedCommand> = [];
  const seen = new Set<string>();
  const pushAll = (items: ReadonlyArray<MisplacedCommand>) => {
    for (const item of items) {
      if (seen.has(item.cmd.id)) continue;
      seen.add(item.cmd.id);
      out.push(item);
    }
  };

  const topVisible = visibleChildren(page.blocks);
  pushAll(findMisplacedInFlow(page.id, topVisible));
  if (topVisible.some((block) => block.column === "side")) {
    pushAll(
      findMisplacedInFlow(
        page.id,
        topVisible.filter((block) => block.column !== "side"),
      ),
    );
    pushAll(
      findMisplacedInFlow(
        page.id,
        topVisible.filter((block) => block.column === "side"),
      ),
    );
  }

  const walkContainers = (blocks: ReadonlyArray<AvalonSpaceBlock>) => {
    for (const block of blocks) {
      if (block.hidden === true || block.type !== "container") continue;
      pushAll(findMisplacedInFlow(block.id, visibleChildren(block.blocks)));
      walkContainers(block.blocks);
    }
  };
  walkContainers(page.blocks);
  return out;
};

const beforeMisplacedCommandLeafIds = (page: AvalonSpacePage | undefined): ReadonlySet<string> => {
  if (page === undefined || page.param !== undefined) return new Set();
  const ids = new Set<string>();
  for (const misplaced of findCommandsBeforeWork(page)) {
    for (const leafId of visibleCommandLeafIds(misplaced.cmd)) ids.add(leafId);
  }
  return ids;
};

const mainAddFirstViolation = (
  commands: ReadonlyArray<CommandEntry>,
  primaryDomain: Domain | undefined,
): {
  readonly first: CommandEntry;
  readonly preferred: CommandEntry;
  readonly reason: "secondary" | "domain";
} | null => {
  if (commands.length < 2) return null;
  const first = commands[0]!;
  const firstPrimary = commands.find((cmd) => !cmd.isSecondary);
  if (first.isSecondary && firstPrimary !== undefined) {
    return { first, preferred: firstPrimary, reason: "secondary" };
  }
  const matchingMain =
    primaryDomain === undefined
      ? undefined
      : commands.find((cmd) => !cmd.isSecondary && cmd.domain === primaryDomain);
  if (
    matchingMain !== undefined &&
    first.domain !== primaryDomain &&
    first.blockId !== matchingMain.blockId
  ) {
    return { first, preferred: matchingMain, reason: "domain" };
  }
  return null;
};

const groupByKey = <T>(
  items: ReadonlyArray<T>,
  keyOf: (item: T) => string,
): Map<string, Array<T>> => {
  const groups = new Map<string, Array<T>>();
  for (const item of items) {
    const key = keyOf(item);
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [item]);
    else list.push(item);
  }
  return groups;
};

const EMPTY_IDS: ReadonlySet<string> = new Set();

const totalFixForList = (
  list: AvalonSpaceListBlock,
  op: AvalonSpaceOpInput | undefined,
  beforeBlock: AvalonSpaceBlock | undefined,
  fullCheck: boolean,
): unknown => {
  if (op?.op === "add" && isObject(op.part) && op.part.id === list.id && "total" in op.part) {
    const { total: _total, ...part } = op.part;
    return { ...op, part };
  }
  if (!fullCheck && beforeBlock?.type === "list") {
    if (op?.op === "set" && op.part === list.id && isObject(op.props)) {
      if (beforeBlock.total !== undefined) {
        return { ...op, props: { ...op.props, total: null } };
      }
      if (Object.keys(op.props).some((key) => key !== "total")) {
        const { total: _total, ...props } = op.props;
        return { ...op, props };
      }
      return undefined;
    }
    if (beforeBlock.total !== undefined) {
      return { op: "set", part: list.id, props: { total: null } };
    }
  }
  return undefined;
};

const listTotalConflictKeys = (page: AvalonSpacePage | undefined): ReadonlySet<string> => {
  if (page === undefined) return EMPTY_IDS;
  const leaves = visibleLeaves(page.blocks);
  const sumKeys = new Set<string>();
  for (const leaf of leaves) {
    if (leaf.type === "figure" && leaf.agg.op === "sum") {
      sumKeys.add(`${sourceScopeKey(leaf.source)}\0${leaf.agg.field}`);
    }
  }
  if (sumKeys.size === 0) return EMPTY_IDS;
  const conflicts = new Set<string>();
  for (const leaf of leaves) {
    if (leaf.type !== "list" || leaf.total === undefined) continue;
    const key = `${sourceScopeKey(leaf.source)}\0${leaf.total}`;
    if (sumKeys.has(key)) conflicts.add(`${leaf.id}\0${key}`);
  }
  return conflicts;
};

const titleFixForBlock = (
  op: AvalonSpaceOpInput | undefined,
  blockId: string,
  suggested: string,
  fullCheck: boolean,
  beforeBlockIds: ReadonlySet<string>,
): unknown => {
  if (op?.op === "add" && isObject(op.part) && op.part.id === blockId) {
    return { ...op, part: { ...op.part, title: suggested } };
  }
  if (op?.op === "set" && op.part === blockId && isObject(op.props)) {
    return { ...op, props: { ...op.props, title: suggested } };
  }
  if (!fullCheck && beforeBlockIds.has(blockId)) {
    return { op: "set", part: blockId, props: { title: suggested } };
  }
  return undefined;
};

const titleFixForPage = (
  op: AvalonSpaceOpInput | undefined,
  pageId: string,
  suggested: string,
  fullCheck: boolean,
): unknown => {
  if (op?.op === "page.add" && isObject(op.page) && op.page.id === pageId) {
    return { ...op, page: { ...op.page, title: suggested } };
  }
  if (op?.op === "page.set" && op.page === pageId) {
    return { ...op, title: suggested };
  }
  if (!fullCheck) return { op: "page.set", page: pageId, title: suggested };
  return undefined;
};

/**
 * Checks a Chief-authored layout change against Avalon Flow's Space layout quality rules.
 * Returns an empty array when valid, or actionable `AvalonSpaceProblem` entries when refused.
 */
export function chiefLayoutProblems(
  input: ChiefLayoutQualityInput,
): ReadonlyArray<AvalonSpaceProblem> {
  const { before, after, ops, creating, blank, controlsOnly = false } = input;
  const fullCheck = creating || blank;
  const info = inspectOps(ops);
  const errors: Array<AvalonSpaceProblem> = [];
  const pushProblem = (problem: {
    readonly code?: AvalonSpaceProblem["code"];
    readonly at?: string | undefined;
    readonly part?: string | undefined;
    readonly message: string;
    readonly allowed?: ReadonlyArray<string> | undefined;
    readonly fix?: unknown;
  }) => {
    errors.push({
      code: problem.code ?? "bad_value",
      ...(problem.at ? { at: problem.at } : {}),
      ...(problem.part === undefined ? {} : { part: problem.part }),
      message: problem.message,
      ...(problem.allowed && problem.allowed.length > 0 ? { allowed: problem.allowed } : {}),
      ...(problem.fix === undefined ? {} : { fix: problem.fix }),
    });
  };

  if ((fullCheck || info.nameOp !== undefined) && isIdLikeTitle(after.name)) {
    const suggested = humanizeTitle(after.name);
    pushProblem({
      at: info.nameOp?.at,
      message: `Use a human-readable Space name instead of "${after.name}".`,
      allowed: [suggested],
      ...(info.nameOp ? { fix: { op: "name", name: suggested } } : {}),
    });
  }

  if (isStarterRebuild(after)) return errors;

  const beforePages = new Map(before.pages.map((page) => [page.id, page] as const));
  const beforeBlockById = new Map(
    avalonSpaceBlocks(before).map((block) => [block.id, block] as const),
  );
  const beforeBlockIds = new Set(beforeBlockById.keys());
  const beforeHierarchy = indexParents(before);
  const afterHierarchy = indexParents(after);

  const atForBlock = (blockId: string): string | undefined => {
    let cursor: string | undefined = blockId;
    while (cursor !== undefined) {
      const at = info.atById.get(cursor);
      if (at !== undefined) return at;
      cursor = afterHierarchy.parentOf.get(cursor);
    }
    return undefined;
  };

  const reportNewDuplicates = <T extends { readonly id: string }>(
    items: ReadonlyArray<T>,
    prevItems: ReadonlyArray<T>,
    keyOf: (item: T) => string,
    describe: (
      dup: T,
      keeper: T,
      key: string,
    ) => { readonly message: string; readonly fix?: unknown },
  ) => {
    const prevByKey = groupByKey(prevItems, keyOf);
    for (const [key, group] of groupByKey(items, keyOf)) {
      if (group.length < 2) continue;
      const prevIds = new Set((prevByKey.get(key) ?? []).map((item) => item.id));
      const keeper = group.find((item) => prevIds.has(item.id)) ?? group[0]!;
      for (const dup of group) {
        if (dup.id === keeper.id) continue;
        if (prevIds.size >= 2 && prevIds.has(dup.id)) continue;
        const { message, fix } = describe(dup, keeper, key);
        pushProblem({ at: atForBlock(dup.id), part: dup.id, message, fix });
      }
    }
  };

  // Human-readable titles on visible pages, blocks and action labels.
  for (const page of after.pages) {
    const pageTitleIssue =
      page.title !== undefined && (fullCheck || info.touchedTitles.has(page.id))
        ? isIdLikeTitle(page.title, page.id)
          ? {
              suggested: humanizeTitle(page.title),
              message: `Give page ${page.id} a human-readable title instead of "${page.title}".`,
            }
          : undefined
        : page.title === undefined &&
            page.param === undefined &&
            page.id !== "home" &&
            (fullCheck || info.addedPages.has(page.id))
          ? {
              suggested: humanizeTitle(page.id),
              message: `Give tab page ${page.id} a human-readable title so the tab does not show its id.`,
            }
          : undefined;
    if (pageTitleIssue !== undefined) {
      pushProblem({
        at: info.atById.get(page.id),
        part: page.id,
        message: pageTitleIssue.message,
        allowed: [pageTitleIssue.suggested],
        fix: titleFixForPage(
          info.opById.get(page.id),
          page.id,
          pageTitleIssue.suggested,
          fullCheck,
        ),
      });
    }

    for (const block of visibleBlocks(page.blocks)) {
      const at = info.atById.get(block.id);
      const op = info.opById.get(block.id);
      const touched = fullCheck || info.touchedTitles.has(block.id);
      const blockTitleIssue =
        block.title !== undefined && touched
          ? isIdLikeTitle(block.title, block.id)
            ? {
                suggested: humanizeTitle(block.title),
                message: `Give ${block.id} a human-readable title instead of "${block.title}".`,
              }
            : undefined
          : block.title === undefined &&
              fullCheck &&
              (block.type === "list" || block.type === "figure" || block.type === "chart")
            ? {
                suggested: humanizeTitle(block.id),
                message: `Give ${block.id} a human-readable title so it never falls back to its id.`,
              }
            : undefined;
      if (blockTitleIssue !== undefined) {
        pushProblem({
          at,
          part: block.id,
          message: blockTitleIssue.message,
          allowed: [blockTitleIssue.suggested],
          fix: titleFixForBlock(op, block.id, blockTitleIssue.suggested, fullCheck, beforeBlockIds),
        });
      }
      if (block.type === "actions" && touched) {
        for (const item of block.items) {
          if (isIdLikeTitle(item.label, item.id)) {
            pushProblem({
              at,
              part: block.id,
              message: `Give action "${item.id}" a human-readable label instead of "${item.label}".`,
              allowed: [humanizeTitle(item.label)],
            });
          }
        }
      }
    }
  }

  // Structural checks evaluate the full candidate layout against `before` so incremental,
  // side-column, container, visibility, and action-item edits cannot bypass them.
  for (const page of after.pages) {
    const prevPage = beforePages.get(page.id);
    const leaves = visibleLeaves(page.blocks);

    // Newly introduced structural duplicates on a page (checked per page so per-tab variants stay allowed).
    const prevLeaves = fullCheck || prevPage === undefined ? [] : visibleLeaves(prevPage.blocks);
    const lists = leaves.filter((leaf): leaf is AvalonSpaceListBlock => leaf.type === "list");
    const figures = leaves.filter((leaf): leaf is AvalonSpaceFigure => leaf.type === "figure");
    const uniqueSlots = leaves.filter(
      (leaf): leaf is AvalonSpaceSlot => leaf.type === "slot" && UNIQUE_PAGE_SLOTS.has(leaf.slot),
    );

    // D1. Duplicate visible lists over the same records/conditions (ignoring sort, title, layout).
    reportNewDuplicates(
      lists,
      prevLeaves.filter((leaf): leaf is AvalonSpaceListBlock => leaf.type === "list"),
      (list) => sourceScopeKey(list.source),
      (dup, keeper) => ({
        message: `Page ${page.id} already shows these records in "${keeper.id}". Use that list's views to switch layouts, or give "${dup.id}" a different filter.`,
        fix:
          !fullCheck &&
          !beforeBlockIds.has(dup.id) &&
          beforeBlockById.get(keeper.id)?.type === "list" &&
          dup.layout !== keeper.layout &&
          keeper.views !== undefined &&
          !keeper.views.includes(dup.layout)
            ? {
                op: "set",
                part: keeper.id,
                props: {
                  views: [...new Set([keeper.layout, ...(keeper.views ?? []), dup.layout])],
                },
              }
            : undefined,
      }),
    );

    // D2. Duplicate visible figures with the same source scope, aggregation, and groupBy.
    reportNewDuplicates(
      figures,
      prevLeaves.filter((leaf): leaf is AvalonSpaceFigure => leaf.type === "figure"),
      figureMetricKey,
      (dup, keeper) => ({
        message: `Page ${page.id} already shows ${figureMetricLabel(dup)} in ${keeper.id}. Remove duplicate figure ${dup.id}, or change its filter, aggregation, or groupBy.`,
      }),
    );

    // D3. list.total duplicated by a same-scope sum figure on the same page.
    const sumFiguresByScopeField = groupByKey(
      figures.filter((fig) => fig.agg.op === "sum"),
      (fig) => `${sourceScopeKey(fig.source)}\0${fig.agg.op === "sum" ? fig.agg.field : ""}`,
    );
    const prevListTotalConflicts = fullCheck ? EMPTY_IDS : listTotalConflictKeys(prevPage);
    for (const list of lists) {
      if (list.total === undefined) continue;
      const scopeField = `${sourceScopeKey(list.source)}\0${list.total}`;
      const matches = sumFiguresByScopeField.get(scopeField);
      if (matches === undefined || matches.length === 0) continue;
      if (!fullCheck && prevListTotalConflicts.has(`${list.id}\0${scopeField}`)) continue;
      const figure = matches.find((fig) => beforeBlockIds.has(fig.id)) ?? matches[0]!;
      pushProblem({
        at: atForBlock(list.id) ?? atForBlock(figure.id),
        part: list.id,
        message: `Page ${page.id} already sums ${list.total} for these ${list.source.list} records in figure ${figure.id}. Drop total from list ${list.id} (or omit figure ${figure.id}) so the same total is not shown twice.`,
        fix: totalFixForList(
          list,
          info.opById.get(list.id),
          beforeBlockById.get(list.id),
          fullCheck,
        ),
      });
    }

    // D4. Repeated identical native work list slot or dealFilters on the same page.
    reportNewDuplicates(
      uniqueSlots,
      prevLeaves.filter(
        (leaf): leaf is AvalonSpaceSlot => leaf.type === "slot" && UNIQUE_PAGE_SLOTS.has(leaf.slot),
      ),
      (slot) => slot.slot,
      (dup, keeper, slotName) => ({
        message: `Page ${page.id} already includes the ${slotName} slot in ${keeper.id}. Place ${slotName} at most once per page and remove duplicate ${dup.id}.`,
      }),
    );

    if (page.param !== undefined) continue;
    const prevHomePage =
      prevPage !== undefined && prevPage.param === undefined ? prevPage : undefined;
    const hasWork = leaves.some(isWorkLeaf);
    const commands = pageCommands(page);
    const hasControls = commands.length > 0 || leaves.some(isSetupLeaf);

    // 1. Command-only page only on explicit request (`controlsOnly: true`), keeping single setup requests working.
    if (!hasWork && hasControls && !isSingleSetupPage(page) && !controlsOnly) {
      const prevHadControlsOnly =
        prevHomePage !== undefined &&
        !isSingleSetupPage(prevHomePage) &&
        !visibleLeaves(prevHomePage.blocks).some(isWorkLeaf) &&
        (pageCommands(prevHomePage).length > 0 ||
          visibleLeaves(prevHomePage.blocks).some(isSetupLeaf));
      if (fullCheck || !prevHadControlsOnly) {
        pushProblem({
          part: page.id,
          message: `Page ${page.id} only has buttons or controls without work or figures. Put the Space's work list or figures on the page first, or pass controlsOnly:true only if the person explicitly asked for a button-only page.`,
          allowed: ["controlsOnly:true", "list", "figure", "chart"],
        });
      }
      continue;
    }

    // Explicit button-only page with no work/figures: skip work-relative command rules.
    if (!hasWork && controlsOnly) continue;

    // 2. Work / figures first.
    if (hasWork) {
      const preExistingLeafIds = fullCheck
        ? EMPTY_IDS
        : beforeMisplacedCommandLeafIds(prevHomePage);
      for (const misplaced of findCommandsBeforeWork(page)) {
        const leafIds = visibleCommandLeafIds(misplaced.cmd);
        if (!fullCheck && leafIds.length > 0 && leafIds.every((id) => preExistingLeafIds.has(id))) {
          continue;
        }
        const canOfferMoveFix =
          !fullCheck &&
          beforeBlockIds.has(misplaced.cmd.id) &&
          beforeHierarchy.directChildren.get(misplaced.parentId)?.has(misplaced.lastWork.id) ===
            true &&
          !isAncestorOf(beforeHierarchy.parentOf, misplaced.cmd.id, misplaced.parentId);
        pushProblem({
          at: atForBlock(misplaced.cmd.id) ?? atForBlock(misplaced.firstWork.id),
          part: misplaced.cmd.id,
          message: `Put work lists or figures before commands on page ${page.id}; ${misplaced.cmd.id} comes before ${misplaced.firstWork.id}.`,
          fix: canOfferMoveFix
            ? {
                op: "move",
                part: misplaced.cmd.id,
                into: misplaced.parentId,
                after: misplaced.lastWork.id,
              }
            : undefined,
        });
      }
    }

    // 3. No unrelated adds on pages showing work/figures.
    const { domains: workDomains, primaryDomain } = pageWorkInfo(page);
    if (hasWork && commands.length > 0) {
      const shownDomains = new Set<Domain>(workDomains);
      const allowedCommands = workDomains.flatMap((domain) => COMMANDS_BY_DOMAIN[domain] ?? []);
      const prevShownDomains = new Set<Domain>(
        prevHomePage === undefined ? [] : pageWorkInfo(prevHomePage).domains,
      );
      const prevUnrelatedCommands = new Set(
        prevHomePage === undefined
          ? []
          : pageCommands(prevHomePage)
              .filter((one) => !prevShownDomains.has(one.domain))
              .map((one) => `${one.blockId}:${one.domain}`),
      );
      for (const cmd of commands) {
        if (shownDomains.has(cmd.domain)) continue;
        if (!fullCheck && prevUnrelatedCommands.has(`${cmd.blockId}:${cmd.domain}`)) continue;
        pushProblem({
          at: atForBlock(cmd.blockId),
          part: cmd.blockId,
          message: `${cmd.label} adds to ${domainLabel(cmd.domain)}, which isn't shown on page ${page.id}. Keep only commands for the work shown here (${workDomains.map(domainLabel).join(", ")}), or add that list first.`,
          allowed: allowedCommands,
        });
      }
    }

    // 4. Main add first.
    const mainViolation = mainAddFirstViolation(commands, primaryDomain);
    if (mainViolation !== null) {
      const prevViolation =
        fullCheck || prevHomePage === undefined
          ? null
          : mainAddFirstViolation(
              pageCommands(prevHomePage),
              pageWorkInfo(prevHomePage).primaryDomain,
            );
      const unchangedViolation =
        prevViolation !== null &&
        prevViolation.reason === mainViolation.reason &&
        prevViolation.first.blockId === mainViolation.first.blockId &&
        prevViolation.first.domain === mainViolation.first.domain &&
        prevViolation.first.isSecondary === mainViolation.first.isSecondary;
      if (!unchangedViolation) {
        const { first, preferred, reason } = mainViolation;
        pushProblem({
          at: atForBlock(first.blockId),
          part: first.blockId,
          message:
            reason === "secondary"
              ? `Put the main add command (${preferred.label}) before secondary command ${first.label}.`
              : `Put the main add command (${preferred.label}) first to match page ${page.id}'s primary work (${domainLabel(primaryDomain!)}).`,
          allowed: [preferred.slot ?? preferred.label],
        });
      }
    }

    // 5. Few secondary commands (at most 1 main add + 3 secondary commands per page).
    if (commands.length > MAX_COMMANDS_PER_PAGE) {
      const prevCount = prevHomePage === undefined ? 0 : pageCommands(prevHomePage).length;
      if (fullCheck || commands.length > prevCount) {
        const overflow = commands[MAX_COMMANDS_PER_PAGE]!;
        pushProblem({
          code: "limit",
          at: atForBlock(overflow.blockId),
          part: overflow.blockId,
          message: `Keep at most 1 main add and ${MAX_COMMANDS_PER_PAGE - 1} secondary commands on page ${page.id} (found ${commands.length}). Remove extra commands, or pass controlsOnly:true only for an explicitly requested button-only page.`,
        });
      }
    }
  }

  return errors;
}
