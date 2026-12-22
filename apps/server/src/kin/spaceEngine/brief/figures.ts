import type { KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { homeCurrency, textLocale } from "../../work/companyProfile.ts";
import { formatMoneyPlain, timeIn } from "../../work/money.ts";
import { addDate, nextMonth } from "../engine.ts";
import type { T } from "../lang.ts";
import { outlinesFor } from "../service/compose.ts";
import { readable } from "../service/words.ts";
import type { Company, Raw, SpaceStore, Who } from "../types.ts";
import { yaml } from "../yaml.ts";
import { spaceStoreForBrief } from "./waits.ts";

export interface BriefFigureSpec {
  readonly space: string;
  readonly spaceName: string;
  readonly written: string;
  readonly name: string;
  readonly label: string;
  readonly period: string | undefined;
}

export interface SpaceBriefFigure {
  readonly space: string;
  readonly spaceName: string;
  readonly name: string;
  readonly label: string;
  readonly period: string | undefined;
  readonly text: string;
  readonly isZero: boolean;
}

export interface SpaceBriefFigureGroup {
  readonly space: string;
  readonly spaceName: string;
  readonly figures: ReadonlyArray<SpaceBriefFigure>;
}

const PERIODS: Readonly<Record<string, (today: string) => { from: string; before: string }>> = {
  today: (today) => ({ from: today, before: addDate(today, 1, "days") ?? today }),
  this_week: (today) => ({
    from: addDate(today, -6, "days") ?? today,
    before: addDate(today, 1, "days") ?? today,
  }),
  last_week: (today) => ({
    from: addDate(today, -7, "days") ?? today,
    before: today,
  }),
  this_month: (today) => ({
    from: `${today.slice(0, 7)}-01`,
    before: `${nextMonth(today.slice(0, 7))}-01`,
  }),
  last_month: (today) => {
    const [year, month] = today.split("-").map(Number) as [number, number];
    const last = month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
    return { from: `${last}-01`, before: `${today.slice(0, 7)}-01` };
  },
  this_year: (today) => ({
    from: `${today.slice(0, 4)}-01-01`,
    before: `${Number(today.slice(0, 4)) + 1}-01-01`,
  }),
};

const stringList = (value: unknown): ReadonlyArray<string> | undefined =>
  Array.isArray(value) && value.every((one) => typeof one === "string") ? value : undefined;

const screenBlockFigures = (screen: Record<string, unknown> | undefined): ReadonlyArray<string> => {
  if (screen === undefined) return [];
  const out: Array<string> = [];
  for (const held of Object.values(screen)) {
    if (typeof held !== "object" || held === null) continue;
    const figs = stringList((held as { figures?: unknown }).figures);
    if (figs !== undefined) out.push(...figs);
  }
  return out;
};

/**
 * Figures each live, non-paused Space marks for briefs:
 * 1) Explicit `brief` (top-level list or `{ figures }`), `screens.brief`, or `screens.home.brief`.
 * 2) Otherwise, the Space's `screens.home` headline figure blocks.
 */
export const markedBriefFigures = (company: Company): ReadonlyArray<BriefFigureSpec> => {
  const outlines = outlinesFor(company);
  const rawBySpace = new Map<string, Record<string, unknown>>();
  for (const source of company.sources) {
    const parsed = yaml(source.body) as Record<string, unknown> | undefined;
    if (parsed && typeof parsed.space === "string") rawBySpace.set(parsed.space, parsed);
  }
  const specs: Array<BriefFigureSpec> = [];
  for (const outline of outlines) {
    if (company.paused.has(outline.space)) continue;
    const raw = rawBySpace.get(outline.space);
    let chosen: ReadonlyArray<string> | undefined;
    if (raw !== undefined && "brief" in raw) {
      const brief = raw.brief;
      chosen =
        stringList(brief) ??
        (typeof brief === "object" && brief !== null
          ? stringList((brief as { figures?: unknown }).figures)
          : undefined) ??
        [];
    } else if ("brief" in outline.screens) {
      chosen = screenBlockFigures(outline.screens.brief);
    } else if (
      outline.screens.home !== undefined &&
      typeof outline.screens.home.brief === "object" &&
      outline.screens.home.brief !== null &&
      "figures" in (outline.screens.home.brief as Record<string, unknown>)
    ) {
      chosen = stringList((outline.screens.home.brief as { figures?: unknown }).figures) ?? [];
    } else {
      chosen = screenBlockFigures(outline.screens.home);
    }
    const seen = new Set<string>();
    for (const written of chosen) {
      const [name = "", how, period] = written.trim().split(/\s+/);
      if (name === "" || !company.c.figures[`${outline.space}__${name}`]) continue;
      if (how === "by") continue;
      const key = `${name}|${how === "in" ? (period ?? "") : ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      specs.push({
        space: outline.space,
        spaceName: outline.name,
        written,
        name,
        label: readable(name),
        period: how === "in" && period !== undefined ? period : undefined,
      });
    }
  }
  return specs;
};

const formatFigureValue = (
  type: T,
  value: Raw,
  home: string,
  locale: string,
): { readonly text: string; readonly isZero: boolean } | undefined => {
  if (value === null || value === undefined) return undefined;
  if (type.t === "money") {
    if (typeof value === "number") {
      return {
        text: formatMoneyPlain({ minor: value, currency: home }),
        isZero: value === 0,
      };
    }
    if (typeof value === "object" && !Array.isArray(value)) {
      const entries = Object.entries(value).filter(([, minor]) => minor !== 0);
      if (entries.length === 0)
        return { text: formatMoneyPlain({ minor: 0, currency: home }), isZero: true };
      return {
        text: entries.map(([currency, minor]) => formatMoneyPlain({ minor, currency })).join(" + "),
        isZero: false,
      };
    }
    return undefined;
  }
  if (type.t === "num") {
    if (typeof value !== "number") return undefined;
    const places = type.places ?? 0;
    const formatted =
      places > 0
        ? value.toLocaleString(locale, {
            minimumFractionDigits: places,
            maximumFractionDigits: places,
          })
        : value.toLocaleString(locale);
    const suffix = type.unit ? (type.unit === "%" ? "%" : ` ${type.unit}`) : "";
    return { text: `${formatted}${suffix}`, isZero: value === 0 };
  }
  if (typeof value === "boolean") return { text: value ? "Yes" : "No", isZero: !value };
  if (typeof value === "string") return value === "" ? undefined : { text: value, isZero: false };
  return undefined;
};

/**
 * Reads owner-only Space figures marked for the brief. Non-owners always receive `[]`.
 * Zero values are omitted unless `includeZero` is true, so empty Spaces stay quiet.
 */
export const readSpaceBriefFigures = Effect.fn("SpaceBrief.readFigures")(function* (input: {
  readonly orgId: string;
  readonly who: Who;
  readonly at: number;
  readonly zone: string;
  readonly home?: string | undefined;
  readonly mode: "morning" | "weekly";
  readonly includeZero?: boolean | undefined;
  readonly store?: SpaceStore | undefined;
  readonly company?: Company | undefined;
}) {
  if (!input.who.owner) return [] as ReadonlyArray<SpaceBriefFigureGroup>;
  const store = input.store ?? (yield* spaceStoreForBrief());
  const company = input.company ?? (yield* store.company(input.orgId));
  if (company.sources.length === 0) return [] as ReadonlyArray<SpaceBriefFigureGroup>;
  const specs = markedBriefFigures(company);
  if (specs.length === 0) return [] as ReadonlyArray<SpaceBriefFigureGroup>;
  const today = timeIn(input.at, input.zone).slice(0, 10);
  const home = input.home ?? (yield* homeCurrency(input.orgId as KinOrgId));
  const locale = yield* textLocale(input.orgId as KinOrgId);
  const bySpace = new Map<
    string,
    { space: string; spaceName: string; figures: Array<SpaceBriefFigure> }
  >();

  for (const spec of specs) {
    const fullName = `${spec.space}__${spec.name}`;
    const fig = company.c.figures[fullName];
    if (fig === undefined) continue;
    const effectivePeriod =
      spec.period ?? (input.mode === "weekly" && fig.dated ? "last_week" : undefined);
    const span = effectivePeriod === undefined ? undefined : PERIODS[effectivePeriod]?.(today);
    const answer = yield* store.figure(input.orgId, input.who, {
      name: fullName,
      ...span,
    });
    if (answer === undefined) continue;
    const formatted = formatFigureValue(fig.node.ty, answer.value, home, locale);
    if (formatted === undefined) continue;
    if (formatted.isZero && input.includeZero !== true) continue;
    const group = bySpace.get(spec.space) ?? {
      space: spec.space,
      spaceName: spec.spaceName,
      figures: [],
    };
    group.figures.push({
      space: spec.space,
      spaceName: spec.spaceName,
      name: spec.name,
      label: spec.label,
      period: effectivePeriod === undefined ? undefined : readable(effectivePeriod).toLowerCase(),
      text: formatted.text,
      isZero: formatted.isZero,
    });
    bySpace.set(spec.space, group);
  }
  return [...bySpace.values()];
});
