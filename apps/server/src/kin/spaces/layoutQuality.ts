import * as NodeUtil from "node:util";
import {
  KIN_SPACE_COMMANDS,
  KIN_SPACE_NATIVE_SLOTS,
  KIN_SPACE_SLOTS,
  kinSpaceBlocks,
  kinSpaceComposeHome,
  kinSpaceIsCommand,
  type KinSpaceBlock,
  type KinSpaceBody,
  type KinSpaceCommand,
  type KinSpaceFigure,
  type KinSpaceList,
  type KinSpaceListBlock,
  type KinSpaceOpInput,
  type KinSpacePage,
  type KinSpaceProblem,
  type KinSpaceRegister,
  type KinSpaceSlot,
  type KinSpaceSource,
  type KinSpaceWhere,
} from "@t3tools/contracts";

import { KIN_SPACE_PRESETS } from "./presets.ts";

/**
 * Pure Chief layout quality rules. Checked against the whole candidate layout before saving so
 * Spaces open with work and figures first, put the main add first with few secondary commands,
 * keep adds related to the work shown, use human-readable titles, reject newly introduced
 * structural duplicates on a page, and build button-only pages only via `controlsOnly: true`.
 */

export interface ChiefLayoutQualityInput {
  /** Layout before ops were applied (`blankSpace` on create/blank, else `composeHome(space, now.body)`). */
  readonly before: KinSpaceBody;
  /** Candidate layout produced by `applyOps` (the layout that would be saved). */
  readonly after: KinSpaceBody;
  /** Ops sent in this `shape` call. */
  readonly ops: ReadonlyArray<KinSpaceOpInput>;
  /** True when creating a new Space (`authoring.create !== undefined`). */
  readonly creating: boolean;
  /** True when rebuilding from blank (`authoring.blank === true`). */
  readonly blank: boolean;
  /** True only when the Chief explicitly passed `controlsOnly: true` for a button-only page. */
  readonly controlsOnly?: boolean;
}

type Domain = "work" | "projects" | "clients" | "deals" | "money" | KinSpaceRegister;

const MAX_COMMANDS_PER_PAGE = 4;

const SECONDARY_COMMANDS: ReadonlySet<string> = new Set<KinSpaceCommand>([
  "importClients",
  "addBills",
  "exchangeRates",
  "exportClients",
  "moneyDates",
  "moneySubscriptions",
  "moneyBills",
  "moneyMonth",
  "moneyOutlook",
  "moneyReports",
  "moneyInvoices",
  "moneyQuotes",
  "moneyGoals",
]);

const SETUP_SLOTS: ReadonlySet<string> = new Set(["bankAlerts", "bankStatement"]);

const WORK_SLOTS: ReadonlySet<string> = new Set([
  "taskQueue",
  "projectList",
  "clientDirectory",
  "moneyLedgers",
  "moneyOwed",
  "moneyLook",
  "moneyBank",
  "moneyRecent",
  "moneyPartners",
  "moneyFolds",
  "dealStages",
  "deal",
  "closedDeals",
  "dealFigures",
  "dealConcerns",
]);

const UNIQUE_PAGE_SLOTS: ReadonlySet<string> = new Set([...WORK_SLOTS, "dealFilters"]);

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

const COMMANDS_BY_DOMAIN: Readonly<Record<string, ReadonlyArray<KinSpaceCommand>>> = {
  work: ["newTask"],
  projects: ["newProject"],
  clients: ["newClient", "newProspect", "importClients", "exportClients"],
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

const KNOWN_SLOT_IDS: ReadonlySet<string> = new Set(KIN_SPACE_SLOTS);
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

const domainOfList = (list: KinSpaceList): Domain => (list === "invoices" ? "money" : list);

const domainOfSlot = (slot: string): Domain | null => {
  switch (slot) {
    case "taskQueue":
    case "newTask":
      return "work";
    case "projectList":
    case "newProject":
      return "projects";
    case "clientDirectory":
    case "newClient":
    case "newProspect":
    case "exportClients":
    case "importClients":
      return "clients";
    case "dealStages":
    case "deal":
    case "closedDeals":
    case "dealFigures":
    case "dealConcerns":
    case "dealFilters":
    case "newDeal":
      return "deals";
    case "moneyDates":
    case "moneySubscriptions":
    case "moneyBills":
    case "moneyMonth":
    case "moneyOutlook":
    case "moneyReports":
    case "moneyInvoices":
    case "moneyQuotes":
    case "moneyGoals":
    case "moneyActions":
    case "moneyLedgers":
    case "moneyOwed":
    case "moneyLook":
    case "moneyBank":
    case "moneyRecent":
    case "moneyPartners":
    case "moneyFolds":
    case "bankAlerts":
    case "bankStatement":
    case "newInvoice":
    case "newExpense":
    case "newReceipt":
    case "addBills":
    case "exchangeRates":
      return "money";
    default:
      return null;
  }
};

const domainLabel = (domain: Domain): string => (domain === "work" ? "tasks" : domain);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const visibleChildren = (blocks: ReadonlyArray<KinSpaceBlock>) =>
  blocks.filter((block) => block.hidden !== true);

const hasWorkOrFigure = (block: KinSpaceBlock): boolean => {
  if (block.hidden === true) return false;
  switch (block.type) {
    case "list":
    case "figure":
    case "chart":
    case "record":
      return true;
    case "slot":
      return WORK_SLOTS.has(block.slot);
    case "container":
      return block.blocks.some(hasWorkOrFigure);
    case "actions":
      return false;
  }
};

const isCommandLeaf = (block: KinSpaceBlock): boolean => {
  if (block.hidden === true) return false;
  if (block.type === "actions") return true;
  return block.type === "slot" && (kinSpaceIsCommand(block.slot) || block.slot === "moneyActions");
};

const isSetupLeaf = (block: KinSpaceBlock): boolean =>
  block.hidden !== true && block.type === "slot" && SETUP_SLOTS.has(block.slot);

const hasVisibleCommand = (block: KinSpaceBlock): boolean => {
  if (block.hidden === true) return false;
  if (isCommandLeaf(block)) return true;
  if (block.type !== "container") return false;
  return block.blocks.some(hasVisibleCommand);
};

const visibleCommandLeafIds = (block: KinSpaceBlock): Array<string> => {
  if (block.hidden === true) return [];
  if (isCommandLeaf(block)) return [block.id];
  if (block.type !== "container") return [];
  const out: Array<string> = [];
  for (const child of block.blocks) out.push(...visibleCommandLeafIds(child));
  return out;
};

const visibleBlocks = (blocks: ReadonlyArray<KinSpaceBlock>): Array<KinSpaceBlock> => {
  const out: Array<KinSpaceBlock> = [];
  const stack: Array<KinSpaceBlock> = [];
  for (let i = blocks.length - 1; i >= 0; i -= 1) stack.push(blocks[i]!);
  while (stack.length > 0) {
    const block = stack.pop()!;
    if (block.hidden === true) continue;
    out.push(block);
    if (block.type === "container") {
      for (let i = block.blocks.length - 1; i >= 0; i -= 1) stack.push(block.blocks[i]!);
    }
  }
  return out;
};

const visibleLeaves = (blocks: ReadonlyArray<KinSpaceBlock>): Array<KinSpaceBlock> =>
  visibleBlocks(blocks).filter((block) => block.type !== "container");

const canonicalWhereClause = (clause: KinSpaceWhere): string => {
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

const canonicalSourceParams = (
  params: KinSpaceSource["params"],
): ReadonlyArray<readonly [string, string]> => {
  if (params === undefined) return [];
  const entries: Array<readonly [string, string]> = [];
  for (const key of ["anchor", "asOf", "scenario", "since"] as const) {
    const value = params[key];
    if (value !== undefined) entries.push([key, value]);
  }
  return entries;
};

const sourceScopeKey = (source: KinSpaceSource): string => {
  const where = [...new Set((source.where ?? []).map(canonicalWhereClause))].sort();
  const params = canonicalSourceParams(source.params);
  return JSON.stringify([source.list, params, where]);
};

const figureMetricKey = (block: KinSpaceFigure): string =>
  JSON.stringify([
    sourceScopeKey(block.source),
    block.agg.op,
    block.agg.op === "sum" ? block.agg.field : null,
    block.groupBy ?? null,
  ]);

const figureMetricLabel = (block: KinSpaceFigure): string => {
  const agg =
    block.agg.op === "count"
      ? `count of ${block.source.list}`
      : `sum of ${block.agg.field} on ${block.source.list}`;
  return block.groupBy === undefined ? agg : `${agg} grouped by ${block.groupBy}`;
};

const isSingleSetupPage = (page: KinSpacePage): boolean => {
  const leaves = visibleLeaves(page.blocks);
  return leaves.length === 1 && isSetupLeaf(leaves[0]!);
};

interface CommandEntry {
  readonly blockId: string;
  readonly label: string;
  readonly slot?: KinSpaceCommand;
  readonly domain: Domain;
  readonly isSecondary: boolean;
}

const pageCommands = (page: KinSpacePage): Array<CommandEntry> => {
  const out: Array<CommandEntry> = [];
  for (const leaf of visibleLeaves(page.blocks)) {
    if (leaf.type === "slot" && kinSpaceIsCommand(leaf.slot)) {
      const domain = domainOfSlot(leaf.slot);
      if (domain === null) continue;
      out.push({
        blockId: leaf.id,
        label: KIN_SPACE_COMMANDS[leaf.slot],
        slot: leaf.slot,
        domain,
        isSecondary: SECONDARY_COMMANDS.has(leaf.slot),
      });
    } else if (leaf.type === "slot" && leaf.slot === "moneyActions") {
      out.push({
        blockId: leaf.id,
        label: KIN_SPACE_NATIVE_SLOTS.moneyActions,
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

const pageWorkInfo = (page: KinSpacePage) => {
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
  if (Object.hasOwn(KIN_SPACE_COMMANDS, raw)) return KIN_SPACE_COMMANDS[raw as KinSpaceCommand];
  if (Object.hasOwn(KIN_SPACE_NATIVE_SLOTS, raw))
    return KIN_SPACE_NATIVE_SLOTS[raw as keyof typeof KIN_SPACE_NATIVE_SLOTS];
  const stripped = raw.trim().replace(/^(?:list:|person:|agent:|mine-|team-)/, "");
  const words = stripped
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!words) return "Overview";
  return words[0]!.toUpperCase() + words.slice(1).toLowerCase();
}

const STARTER_PAGES: ReadonlyArray<ReadonlyArray<KinSpacePage>> = Object.entries(
  KIN_SPACE_PRESETS,
).flatMap(([id, body]) => [body.pages, kinSpaceComposeHome(id, body).pages]);

const isStarterRebuild = (body: KinSpaceBody): boolean =>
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

const inspectOps = (ops: ReadonlyArray<KinSpaceOpInput>) => {
  const atById = new Map<string, string>();
  const opById = new Map<string, KinSpaceOpInput>();
  const touchedTitles = new Set<string>();
  const addedPages = new Set<string>();
  let nameOp: { readonly at: string; readonly op: KinSpaceOpInput } | undefined;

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

const indexParents = (body: KinSpaceBody) => {
  const parentOf = new Map<string, string>();
  const directChildren = new Map<string, Set<string>>();
  const visit = (placeId: string, blocks: ReadonlyArray<KinSpaceBlock>) => {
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
  readonly cmd: KinSpaceBlock;
  readonly firstWork: KinSpaceBlock;
  readonly lastWork: KinSpaceBlock;
  readonly parentId: string;
}

const findMisplacedInFlow = (
  parentId: string,
  flow: ReadonlyArray<KinSpaceBlock>,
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

const findCommandsBeforeWork = (page: KinSpacePage): Array<MisplacedCommand> => {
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

  const walkContainers = (blocks: ReadonlyArray<KinSpaceBlock>) => {
    for (const block of blocks) {
      if (block.hidden === true || block.type !== "container") continue;
      pushAll(findMisplacedInFlow(block.id, visibleChildren(block.blocks)));
      walkContainers(block.blocks);
    }
  };
  walkContainers(page.blocks);
  return out;
};

const beforeMisplacedCommandLeafIds = (page: KinSpacePage | undefined): ReadonlySet<string> => {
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

const idsByKey = <T extends { readonly id: string }>(
  items: ReadonlyArray<T>,
  keyOf: (item: T) => string,
): Map<string, Set<string>> => {
  const out = new Map<string, Set<string>>();
  for (const item of items) {
    const key = keyOf(item);
    const set = out.get(key);
    if (set === undefined) out.set(key, new Set([item.id]));
    else set.add(item.id);
  }
  return out;
};

const EMPTY_IDS: ReadonlySet<string> = new Set();

const omitRecordKey = (
  record: Readonly<Record<string, unknown>>,
  key: string,
): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [entryKey, value] of Object.entries(record)) {
    if (entryKey !== key) out[entryKey] = value;
  }
  return out;
};

const totalFixForList = (
  list: KinSpaceListBlock,
  op: KinSpaceOpInput | undefined,
  beforeBlock: KinSpaceBlock | undefined,
  fullCheck: boolean,
): unknown => {
  if (op?.op === "add" && isObject(op.part) && op.part.id === list.id && "total" in op.part) {
    return { ...op, part: omitRecordKey(op.part, "total") };
  }
  if (!fullCheck && beforeBlock?.type === "list") {
    if (op?.op === "set" && op.part === list.id && isObject(op.props)) {
      if (beforeBlock.total !== undefined) {
        return { ...op, props: { ...op.props, total: null } };
      }
      if (Object.keys(op.props).some((key) => key !== "total")) {
        return { ...op, props: omitRecordKey(op.props, "total") };
      }
      return undefined;
    }
    if (beforeBlock.total !== undefined) {
      return { op: "set", part: list.id, props: { total: null } };
    }
  }
  return undefined;
};

const listTotalConflictKeys = (page: KinSpacePage | undefined): ReadonlySet<string> => {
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
  op: KinSpaceOpInput | undefined,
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
  op: KinSpaceOpInput | undefined,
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
 * Returns an empty array when valid, or actionable `KinSpaceProblem` entries when refused.
 */
export function chiefLayoutProblems(
  input: ChiefLayoutQualityInput,
): ReadonlyArray<KinSpaceProblem> {
  const { before, after, ops, creating, blank, controlsOnly = false } = input;
  const fullCheck = creating || blank;
  const info = inspectOps(ops);
  const errors: Array<KinSpaceProblem> = [];

  if (fullCheck || info.nameOp !== undefined) {
    if (isIdLikeTitle(after.name)) {
      const suggested = humanizeTitle(after.name);
      errors.push({
        code: "bad_value",
        ...(info.nameOp ? { at: info.nameOp.at } : {}),
        message: `Use a human-readable Space name instead of "${after.name}".`,
        allowed: [suggested],
        ...(info.nameOp ? { fix: { op: "name", name: suggested } } : {}),
      });
    }
  }

  if (isStarterRebuild(after)) return errors;

  const beforePages = new Map(before.pages.map((page) => [page.id, page] as const));
  const beforeBlockById = new Map(
    kinSpaceBlocks(before).map((block) => [block.id, block] as const),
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

  // Human-readable titles on visible pages, blocks and action labels.
  for (const page of after.pages) {
    const pageAt = info.atById.get(page.id);
    const pageOp = info.opById.get(page.id);
    if (page.title !== undefined && (fullCheck || info.touchedTitles.has(page.id))) {
      if (isIdLikeTitle(page.title, page.id)) {
        const suggested = humanizeTitle(page.title);
        const fix = titleFixForPage(pageOp, page.id, suggested, fullCheck);
        errors.push({
          code: "bad_value",
          ...(pageAt ? { at: pageAt } : {}),
          part: page.id,
          message: `Give page ${page.id} a human-readable title instead of "${page.title}".`,
          allowed: [suggested],
          ...(fix === undefined ? {} : { fix }),
        });
      }
    } else if (
      page.title === undefined &&
      page.param === undefined &&
      page.id !== "home" &&
      (fullCheck || info.addedPages.has(page.id))
    ) {
      const suggested = humanizeTitle(page.id);
      const fix = titleFixForPage(pageOp, page.id, suggested, fullCheck);
      errors.push({
        code: "bad_value",
        ...(pageAt ? { at: pageAt } : {}),
        part: page.id,
        message: `Give tab page ${page.id} a human-readable title so the tab does not show its id.`,
        allowed: [suggested],
        ...(fix === undefined ? {} : { fix }),
      });
    }

    for (const block of visibleBlocks(page.blocks)) {
      const at = info.atById.get(block.id);
      const op = info.opById.get(block.id);
      const touched = fullCheck || info.touchedTitles.has(block.id);
      if (block.title !== undefined && touched) {
        if (isIdLikeTitle(block.title, block.id)) {
          const suggested = humanizeTitle(block.title);
          const fix = titleFixForBlock(op, block.id, suggested, fullCheck, beforeBlockIds);
          errors.push({
            code: "bad_value",
            ...(at ? { at } : {}),
            part: block.id,
            message: `Give ${block.id} a human-readable title instead of "${block.title}".`,
            allowed: [suggested],
            ...(fix === undefined ? {} : { fix }),
          });
        }
      } else if (
        block.title === undefined &&
        fullCheck &&
        (block.type === "list" || block.type === "figure" || block.type === "chart")
      ) {
        const suggested = humanizeTitle(block.id);
        const fix = titleFixForBlock(op, block.id, suggested, fullCheck, beforeBlockIds);
        errors.push({
          code: "bad_value",
          ...(at ? { at } : {}),
          part: block.id,
          message: `Give ${block.id} a human-readable title so it never falls back to its id.`,
          allowed: [suggested],
          ...(fix === undefined ? {} : { fix }),
        });
      }
      if (block.type === "actions" && touched) {
        for (const item of block.items) {
          if (isIdLikeTitle(item.label, item.id)) {
            const suggested = humanizeTitle(item.label);
            errors.push({
              code: "bad_value",
              ...(at ? { at } : {}),
              part: block.id,
              message: `Give action "${item.id}" a human-readable label instead of "${item.label}".`,
              allowed: [suggested],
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
    const lists = leaves.filter((leaf): leaf is KinSpaceListBlock => leaf.type === "list");
    const figures = leaves.filter((leaf): leaf is KinSpaceFigure => leaf.type === "figure");
    const uniqueSlots = leaves.filter(
      (leaf): leaf is KinSpaceSlot => leaf.type === "slot" && UNIQUE_PAGE_SLOTS.has(leaf.slot),
    );

    // D1. Duplicate visible lists over the same records/conditions (ignoring sort, title, layout).
    const prevListIdsByScope = idsByKey(
      prevLeaves.filter((leaf): leaf is KinSpaceListBlock => leaf.type === "list"),
      (list) => sourceScopeKey(list.source),
    );
    for (const [scope, group] of groupByKey(lists, (list) => sourceScopeKey(list.source))) {
      if (group.length < 2) continue;
      const prevIds = prevListIdsByScope.get(scope) ?? EMPTY_IDS;
      const keeper = group.find((list) => prevIds.has(list.id)) ?? group[0]!;
      for (const dup of group) {
        if (dup.id === keeper.id) continue;
        if (prevIds.size >= 2 && prevIds.has(dup.id)) continue;
        const at = atForBlock(dup.id);
        const canOfferViewsFix =
          !fullCheck &&
          !beforeBlockIds.has(dup.id) &&
          beforeBlockById.get(keeper.id)?.type === "list" &&
          dup.layout !== keeper.layout &&
          keeper.views !== undefined &&
          !keeper.views.includes(dup.layout);
        const fix = canOfferViewsFix
          ? {
              op: "set",
              part: keeper.id,
              props: {
                views: [...new Set([keeper.layout, ...(keeper.views ?? []), dup.layout])],
              },
            }
          : undefined;
        const message = `Page ${page.id} already shows these records in "${keeper.id}". Use that list's views to switch layouts, or give "${dup.id}" a different filter.`;
        errors.push({
          code: "bad_value",
          ...(at ? { at } : {}),
          part: dup.id,
          message,
          ...(fix === undefined ? {} : { fix }),
        });
      }
    }

    // D2. Duplicate visible figures with the same source scope, aggregation, and groupBy.
    const prevFigureIdsByMetric = idsByKey(
      prevLeaves.filter((leaf): leaf is KinSpaceFigure => leaf.type === "figure"),
      figureMetricKey,
    );
    for (const [metricKey, group] of groupByKey(figures, figureMetricKey)) {
      if (group.length < 2) continue;
      const prevIds = prevFigureIdsByMetric.get(metricKey) ?? EMPTY_IDS;
      const keeper = group.find((fig) => prevIds.has(fig.id)) ?? group[0]!;
      for (const dup of group) {
        if (dup.id === keeper.id) continue;
        if (prevIds.size >= 2 && prevIds.has(dup.id)) continue;
        const at = atForBlock(dup.id);
        errors.push({
          code: "bad_value",
          ...(at ? { at } : {}),
          part: dup.id,
          message: `Page ${page.id} already shows ${figureMetricLabel(dup)} in ${keeper.id}. Remove duplicate figure ${dup.id}, or change its filter, aggregation, or groupBy.`,
        });
      }
    }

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
      const at = atForBlock(list.id) ?? atForBlock(figure.id);
      const fix = totalFixForList(
        list,
        info.opById.get(list.id),
        beforeBlockById.get(list.id),
        fullCheck,
      );
      errors.push({
        code: "bad_value",
        ...(at ? { at } : {}),
        part: list.id,
        message: `Page ${page.id} already sums ${list.total} for these ${list.source.list} records in figure ${figure.id}. Drop total from list ${list.id} (or omit figure ${figure.id}) so the same total is not shown twice.`,
        ...(fix === undefined ? {} : { fix }),
      });
    }

    // D4. Repeated identical native work list slot or dealFilters on the same page.
    const prevSlotIdsByName = idsByKey(
      prevLeaves.filter(
        (leaf): leaf is KinSpaceSlot => leaf.type === "slot" && UNIQUE_PAGE_SLOTS.has(leaf.slot),
      ),
      (slot) => slot.slot,
    );
    for (const [slotName, group] of groupByKey(uniqueSlots, (slot) => slot.slot)) {
      if (group.length < 2) continue;
      const prevIds = prevSlotIdsByName.get(slotName) ?? EMPTY_IDS;
      const keeper = group.find((slot) => prevIds.has(slot.id)) ?? group[0]!;
      for (const dup of group) {
        if (dup.id === keeper.id) continue;
        if (prevIds.size >= 2 && prevIds.has(dup.id)) continue;
        const at = atForBlock(dup.id);
        errors.push({
          code: "bad_value",
          ...(at ? { at } : {}),
          part: dup.id,
          message: `Page ${page.id} already includes the ${slotName} slot in ${keeper.id}. Place ${slotName} at most once per page and remove duplicate ${dup.id}.`,
        });
      }
    }

    if (page.param !== undefined) continue;
    const prevHomePage =
      prevPage !== undefined && prevPage.param === undefined ? prevPage : undefined;
    const hasWork = leaves.some(hasWorkOrFigure);
    const commands = pageCommands(page);
    const hasControls = commands.length > 0 || leaves.some(isSetupLeaf);

    // 1. Command-only page only on explicit request (`controlsOnly: true`), keeping single setup requests working.
    if (!hasWork && hasControls && !isSingleSetupPage(page) && !controlsOnly) {
      const prevHadControlsOnly =
        prevHomePage !== undefined &&
        !isSingleSetupPage(prevHomePage) &&
        !visibleLeaves(prevHomePage.blocks).some(hasWorkOrFigure) &&
        (pageCommands(prevHomePage).length > 0 ||
          visibleLeaves(prevHomePage.blocks).some(isSetupLeaf));
      if (fullCheck || !prevHadControlsOnly) {
        errors.push({
          code: "bad_value",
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
        const at = atForBlock(misplaced.cmd.id) ?? atForBlock(misplaced.firstWork.id);
        const canOfferMoveFix =
          !fullCheck &&
          beforeBlockIds.has(misplaced.cmd.id) &&
          beforeHierarchy.directChildren.get(misplaced.parentId)?.has(misplaced.lastWork.id) ===
            true &&
          !isAncestorOf(beforeHierarchy.parentOf, misplaced.cmd.id, misplaced.parentId);
        errors.push({
          code: "bad_value",
          ...(at ? { at } : {}),
          part: misplaced.cmd.id,
          message: `Put work lists or figures before commands on page ${page.id}; ${misplaced.cmd.id} comes before ${misplaced.firstWork.id}.`,
          ...(canOfferMoveFix
            ? {
                fix: {
                  op: "move",
                  part: misplaced.cmd.id,
                  into: misplaced.parentId,
                  after: misplaced.lastWork.id,
                },
              }
            : {}),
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
        const at = atForBlock(cmd.blockId);
        errors.push({
          code: "bad_value",
          ...(at ? { at } : {}),
          part: cmd.blockId,
          message: `${cmd.label} adds to ${domainLabel(cmd.domain)}, which isn't shown on page ${page.id}. Keep only commands for the work shown here (${workDomains.map(domainLabel).join(", ")}), or add that list first.`,
          ...(allowedCommands.length > 0 ? { allowed: allowedCommands } : {}),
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
        const at = atForBlock(first.blockId);
        errors.push({
          code: "bad_value",
          ...(at ? { at } : {}),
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
        const at = atForBlock(overflow.blockId);
        errors.push({
          code: "limit",
          ...(at ? { at } : {}),
          part: overflow.blockId,
          message: `Keep at most 1 main add and ${MAX_COMMANDS_PER_PAGE - 1} secondary commands on page ${page.id} (found ${commands.length}). Remove extra commands, or pass controlsOnly:true only for an explicitly requested button-only page.`,
        });
      }
    }
  }

  return errors;
}
