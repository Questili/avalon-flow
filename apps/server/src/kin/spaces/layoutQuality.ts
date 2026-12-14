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
  type KinSpaceList,
  type KinSpaceOpInput,
  type KinSpacePage,
  type KinSpaceProblem,
  type KinSpaceRegister,
} from "@t3tools/contracts";

import { KIN_SPACE_PRESETS } from "./presets.ts";

/**
 * Pure Chief layout quality rules. Checked before saving a Chief-authored layout so Spaces open
 * with work and figures first, put the main add first with few secondary commands, keep adds
 * related to the work shown, use human-readable titles, and build button-only pages only when
 * explicitly requested via `controlsOnly: true`.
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

const isPureCommandBlock = (block: KinSpaceBlock): boolean => {
  if (block.hidden === true) return false;
  if (isCommandLeaf(block)) return true;
  if (block.type !== "container") return false;
  const shown = visibleChildren(block.blocks);
  return (
    shown.length > 0 &&
    shown.every((child) => isPureCommandBlock(child) || isSetupLeaf(child)) &&
    shown.some(isPureCommandBlock)
  );
};

const visibleLeaves = (blocks: ReadonlyArray<KinSpaceBlock>): Array<KinSpaceBlock> => {
  const out: Array<KinSpaceBlock> = [];
  for (const block of blocks) {
    if (block.hidden === true) continue;
    if (block.type === "container") out.push(...visibleLeaves(block.blocks));
    else out.push(block);
  }
  return out;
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

const rawPartHasCommand = (part: unknown): boolean => {
  if (!isObject(part)) return false;
  if (part.type === "actions") return true;
  if (
    part.type === "slot" &&
    typeof part.slot === "string" &&
    (kinSpaceIsCommand(part.slot) || part.slot === "moneyActions" || SETUP_SLOTS.has(part.slot))
  )
    return true;
  if (part.type === "container" && Array.isArray(part.blocks))
    return part.blocks.some(rawPartHasCommand);
  return false;
};

const rawPartIds = (part: unknown): Array<string> => {
  if (!isObject(part)) return [];
  const ids: Array<string> = [];
  if (typeof part.id === "string") ids.push(part.id);
  if (part.type === "container" && Array.isArray(part.blocks)) {
    for (const child of part.blocks) ids.push(...rawPartIds(child));
  }
  return ids;
};

const inspectOps = (ops: ReadonlyArray<KinSpaceOpInput>, after: KinSpaceBody) => {
  const afterById = new Map(kinSpaceBlocks(after).map((block) => [block.id, block] as const));
  const atById = new Map<string, string>();
  const opById = new Map<string, KinSpaceOpInput>();
  const touchedTitles = new Set<string>();
  const addedPages = new Set<string>();
  let nameOp: { readonly at: string; readonly op: KinSpaceOpInput } | undefined;
  let addsCommand = false;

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
          if (rawPartHasCommand(op.part)) addsCommand = true;
        }
        break;
      case "set":
        if (typeof op.part === "string" && isObject(op.props)) {
          atById.set(op.part, at);
          opById.set(op.part, op);
          if ("title" in op.props || "items" in op.props) touchedTitles.add(op.part);
          if (
            op.props.type === "actions" ||
            (typeof op.props.slot === "string" &&
              (kinSpaceIsCommand(op.props.slot) || op.props.slot === "moneyActions"))
          )
            addsCommand = true;
        }
        break;
      case "move":
        if (typeof op.part === "string") {
          atById.set(op.part, at);
          opById.set(op.part, op);
          const moved = afterById.get(op.part);
          if (moved !== undefined && (isPureCommandBlock(moved) || isSetupLeaf(moved)))
            addsCommand = true;
        }
        break;
    }
  }
  return { atById, opById, touchedTitles, addedPages, nameOp, addsCommand };
};

interface MisplacedCommand {
  readonly cmd: KinSpaceBlock;
  readonly firstWork: KinSpaceBlock;
  readonly lastWork: KinSpaceBlock;
  readonly parentId: string;
}

const findCommandsBeforeWork = (
  parentId: string,
  blocks: ReadonlyArray<KinSpaceBlock>,
  skipSide: boolean,
): Array<MisplacedCommand> => {
  const out: Array<MisplacedCommand> = [];
  const flow = blocks.filter(
    (block) => block.hidden !== true && (!skipSide || block.column !== "side"),
  );
  const firstWorkIndex = flow.findIndex(hasWorkOrFigure);
  if (firstWorkIndex > 0) {
    const firstWork = flow[firstWorkIndex]!;
    let lastWork = firstWork;
    for (const block of flow) if (hasWorkOrFigure(block)) lastWork = block;
    for (let i = 0; i < firstWorkIndex; i += 1) {
      const candidate = flow[i]!;
      if (isPureCommandBlock(candidate))
        out.push({ cmd: candidate, firstWork, lastWork, parentId });
    }
  }
  for (const block of blocks) {
    if (block.hidden !== true && block.type === "container")
      out.push(...findCommandsBeforeWork(block.id, block.blocks, false));
  }
  return out;
};

const beforeCommandIdsBeforeWork = (page: KinSpacePage | undefined): ReadonlySet<string> =>
  page === undefined
    ? new Set()
    : new Set(findCommandsBeforeWork(page.id, page.blocks, true).map((one) => one.cmd.id));

const titleFixForBlock = (
  op: KinSpaceOpInput | undefined,
  blockId: string,
  suggested: string,
  fullCheck: boolean,
): unknown => {
  if (op?.op === "add" && isObject(op.part) && op.part.id === blockId) {
    return { ...op, part: { ...op.part, title: suggested } };
  }
  if (op?.op === "set" && op.part === blockId && isObject(op.props)) {
    return { ...op, props: { ...op.props, title: suggested } };
  }
  if (!fullCheck) return { op: "set", part: blockId, props: { title: suggested } };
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
  const info = inspectOps(ops, after);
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

  // Human-readable titles on pages, blocks and action labels.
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

    for (const block of kinSpaceBlocks({ ...after, pages: [page] })) {
      if (block.hidden === true) continue;
      const at = info.atById.get(block.id);
      const op = info.opById.get(block.id);
      const touched = fullCheck || info.touchedTitles.has(block.id);
      if (block.title !== undefined && touched) {
        if (isIdLikeTitle(block.title, block.id)) {
          const suggested = humanizeTitle(block.title);
          const fix = titleFixForBlock(op, block.id, suggested, fullCheck);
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
        const fix = titleFixForBlock(op, block.id, suggested, fullCheck);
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

  // Structural checks apply when creating, rebuilding from blank, or adding/moving commands.
  if (!fullCheck && !info.addsCommand) return errors;

  const beforePages = new Map(before.pages.map((page) => [page.id, page] as const));
  const beforeBlockIds = new Set(kinSpaceBlocks(before).map((block) => block.id));

  for (const page of after.pages) {
    if (page.param !== undefined) continue;
    const prevPage = beforePages.get(page.id);
    const leaves = visibleLeaves(page.blocks);
    const hasWork = leaves.some(hasWorkOrFigure);
    const commands = pageCommands(page);
    const hasControls = commands.length > 0 || leaves.some(isSetupLeaf);

    // 1. Command-only page only on explicit request (`controlsOnly: true`), keeping single setup requests working.
    if (!hasWork && hasControls && !isSingleSetupPage(page) && !controlsOnly) {
      const prevHadControlsOnly =
        prevPage !== undefined &&
        !isSingleSetupPage(prevPage) &&
        !visibleLeaves(prevPage.blocks).some(hasWorkOrFigure) &&
        (pageCommands(prevPage).length > 0 || visibleLeaves(prevPage.blocks).some(isSetupLeaf));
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
      const preExisting = fullCheck ? new Set<string>() : beforeCommandIdsBeforeWork(prevPage);
      for (const misplaced of findCommandsBeforeWork(page.id, page.blocks, true)) {
        if (preExisting.has(misplaced.cmd.id)) continue;
        const at = info.atById.get(misplaced.cmd.id);
        errors.push({
          code: "bad_value",
          ...(at ? { at } : {}),
          part: misplaced.cmd.id,
          message: `Put work lists or figures before commands on page ${page.id}; ${misplaced.cmd.id} comes before ${misplaced.firstWork.id}.`,
          ...(!fullCheck && beforeBlockIds.has(misplaced.cmd.id)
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
      const prevCommands = new Set(
        prevPage === undefined
          ? []
          : pageCommands(prevPage).map((one) => `${one.blockId}:${one.domain}`),
      );
      for (const cmd of commands) {
        if (shownDomains.has(cmd.domain)) continue;
        if (!fullCheck && prevCommands.has(`${cmd.blockId}:${cmd.domain}`)) continue;
        const at = info.atById.get(cmd.blockId);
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
    if (commands.length >= 2) {
      const first = commands[0]!;
      const firstPrimary = commands.find((cmd) => !cmd.isSecondary);
      const matchingMain =
        primaryDomain === undefined
          ? undefined
          : commands.find((cmd) => !cmd.isSecondary && cmd.domain === primaryDomain);
      const prevFirst = prevPage === undefined ? undefined : pageCommands(prevPage)[0];
      const unchangedOrder =
        !fullCheck &&
        prevFirst !== undefined &&
        prevFirst.blockId === first.blockId &&
        prevFirst.label === first.label;

      if (!unchangedOrder) {
        if (first.isSecondary && firstPrimary !== undefined) {
          const at = info.atById.get(first.blockId);
          errors.push({
            code: "bad_value",
            ...(at ? { at } : {}),
            part: first.blockId,
            message: `Put the main add command (${firstPrimary.label}) before secondary command ${first.label}.`,
            allowed: [firstPrimary.slot ?? firstPrimary.label],
          });
        } else if (
          matchingMain !== undefined &&
          first.domain !== primaryDomain &&
          first.blockId !== matchingMain.blockId
        ) {
          const at = info.atById.get(first.blockId);
          errors.push({
            code: "bad_value",
            ...(at ? { at } : {}),
            part: first.blockId,
            message: `Put the main add command (${matchingMain.label}) first to match page ${page.id}'s primary work (${domainLabel(primaryDomain!)}).`,
            allowed: [matchingMain.slot ?? matchingMain.label],
          });
        }
      }
    }

    // 5. Few secondary commands (at most 1 main add + 3 secondary commands per page).
    if (commands.length > MAX_COMMANDS_PER_PAGE) {
      const prevCount = prevPage === undefined ? 0 : pageCommands(prevPage).length;
      if (fullCheck || commands.length > prevCount) {
        const overflow = commands[MAX_COMMANDS_PER_PAGE]!;
        const at = info.atById.get(overflow.blockId);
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
