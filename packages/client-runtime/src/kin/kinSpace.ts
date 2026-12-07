import type {
  KinRecordKey,
  KinSpaceBlockRead,
  KinSpaceRow,
  KinSpaceSubscribeInput,
  KinSpaceView,
} from "@t3tools/contracts";
import * as Stream from "effect/Stream";

import { subscribe } from "../rpc/index.ts";
import {
  KIN_MONEY_HOME,
  kinBankHero,
  type KinBankHeroView,
  kinMonthFold,
  kinNextDaysLine,
  kinOwedRows,
  kinPartnerRows,
  kinRecentView,
  kinToLookLine,
} from "./kinMoneyHome.ts";
import { kinMoneyView, type KinListOpen } from "./kinMoney.ts";
import { resubscribeWhenKinReturns, retryWhileKinUnavailable } from "./kinStreams.ts";

/**
 * A space drawn from its definition: the host sends the definition and the reads its shown blocks
 * name, for this viewer; this turns each block into rows both clients draw with their own parts.
 * Every figure is the host's; nothing here adds up.
 */

export const KIN_SPACE_LABEL = "kin:space";

const KIN_SPACE_WORDS = {
  update: "Update Avalon Flow to see this part.",
} as const;

/** The space as the host keeps it current for this viewer (`kin.space.subscribe`). */
export const kinSpaceLiveStream = (input: KinSpaceSubscribeInput) =>
  Stream.suspend(() =>
    resubscribeWhenKinReturns(
      retryWhileKinUnavailable(subscribe("kin.space.subscribe", input)),
      Stream.empty,
      Stream.empty,
    ),
  );

/** Where a row goes: one of the space's pages, a list as a figure counted it, or one entry. */
export type KinSpaceOpen =
  | { readonly page: "bank" | "month" | "outlook" | "look" | "more" }
  | {
      readonly page: "entries";
      /** The figure's own id; `label` adds its words on a new line, as the phone's page takes it. */
      readonly figure: string;
      readonly label: string;
    }
  | { readonly list: KinListOpen }
  | { readonly key: KinRecordKey };

export interface KinSpaceRowView {
  readonly id: string;
  readonly label: string;
  readonly line: string | null;
  /** Drawn after the line in red. */
  readonly late: string | null;
  /** The line in orange: something to look at. */
  readonly look: boolean;
  readonly amounts: ReadonlyArray<string>;
  readonly about: string | null;
  readonly open: KinSpaceOpen | null;
}

export type KinSpacePart =
  | {
      readonly kind: "hero";
      readonly id: string;
      readonly label: string;
      readonly hero: KinBankHeroView;
      readonly open: KinSpaceOpen;
    }
  | {
      readonly kind: "rows";
      readonly id: string;
      readonly title: string | null;
      /** A list the rows come from, opened whole beside the title. */
      readonly all: KinListOpen | null;
      readonly rows: ReadonlyArray<KinSpaceRowView>;
      /** The one quiet line drawn when its figures have nothing. */
      readonly nothing: string | null;
    }
  | { readonly kind: "unknown"; readonly id: string; readonly text: string };

export type KinSpaceScreen =
  /** The host refuses this viewer the reads the space is made of. */
  | { readonly state: "refused" }
  | {
      readonly state: "ready";
      /** Nothing tracked yet: what would only say "nothing" is left out. */
      readonly empty: boolean;
      /** In order. A wide screen draws `main` beside `side`; narrower, `side` follows `main`. */
      readonly main: ReadonlyArray<KinSpacePart>;
      readonly side: ReadonlyArray<KinSpacePart>;
      readonly asOf: string | null;
    };

const row = (
  id: string,
  rest: Partial<KinSpaceRowView> & Pick<KinSpaceRowView, "label">,
): KinSpaceRowView => ({
  id,
  line: null,
  late: null,
  look: false,
  amounts: [],
  about: null,
  open: null,
  ...rest,
});

/** Draws `view` for its viewer: `facts` is how many money facts are open for them. */
export function kinSpaceScreen(
  view: KinSpaceView,
  input: { readonly now: Date; readonly facts: number; readonly home: string | null },
): KinSpaceScreen {
  const { data } = view;
  const blocks = view.definition.body.blocks.filter((block) => block.hidden !== true);
  const needsSummary = blocks.some((block) =>
    block.type === "group" && "rows" in block
      ? block.rows.some((one) => one.type === "figure" || one.type === "needsYou")
      : false,
  );
  if (needsSummary && data.summary === undefined) return { state: "refused" };
  const lists = data.lists?.lists ?? [];
  const summary = data.summary ?? null;
  const empty = summary !== null && kinMoneyView(summary, lists).empty;

  const rowOf = (one: KinSpaceRow): KinSpaceRowView | null => {
    if (one.hidden === true) return null;
    switch (one.type) {
      case "link":
        return row(one.id, {
          label: one.label ?? KIN_MONEY_HOME.moreTitle,
          line: one.line ?? KIN_MONEY_HOME.setup,
          open: { page: one.opens },
        });
      case "needsYou": {
        if (summary === null || empty) return null;
        const line = kinToLookLine(summary, input.facts);
        if (line === null) return null;
        return row(one.id, {
          label: one.label ?? KIN_MONEY_HOME.toLook,
          line,
          open: { page: "look" },
        });
      }
      case "figure": {
        if (summary === null || empty) return null;
        if (one.of === "month") {
          const month = kinMonthFold(summary);
          return row(one.id, {
            label: one.label ?? month.title,
            line: month.line,
            open: { page: "month" },
          });
        }
        if (one.of === "outlook.next30") {
          if (data.outlook === undefined) return null;
          return row(one.id, {
            label: one.label ?? KIN_MONEY_HOME.nextDays,
            line: kinNextDaysLine(data.outlook),
            open: { page: "outlook" },
          });
        }
        const owed = kinOwedRows(summary, lists, data.invoicesOn).find(
          (found) => found.id === (one.of === "owed.clients" ? "clients" : "you"),
        );
        if (owed === undefined) return null;
        return row(one.id, {
          label: one.label ?? owed.title,
          line: owed.line,
          late: owed.late,
          amounts: owed.amounts,
          about: owed.about,
          open: owed.open === null ? null : { list: owed.open },
        });
      }
    }
  };

  const partOf = (block: KinSpaceBlockRead): KinSpacePart | null => {
    switch (block.type) {
      case "figure": {
        if (!("of" in block) || data.cash === undefined) return null;
        return {
          kind: "hero",
          id: block.id,
          label: ("label" in block ? block.label : undefined) ?? KIN_MONEY_HOME.bank,
          hero: kinBankHero(data.cash, input.now, input.home),
          open: { page: "bank" },
        };
      }
      case "list": {
        if (!("of" in block) || data.cash === undefined) return null;
        const title = "title" in block ? block.title : undefined;
        if (block.of === "bank.recent") {
          const recent = kinRecentView(data.cash, input.now);
          if (recent === null) return null;
          return {
            kind: "rows",
            id: block.id,
            title: title ?? recent.title,
            all: recent.all,
            nothing: null,
            rows: recent.rows.map((one) =>
              row(one.key, {
                label: one.title,
                line: one.line,
                look: one.look,
                amounts: [one.amount],
                open: { key: one.key },
              }),
            ),
          };
        }
        const partners = kinPartnerRows(data.cash);
        if (partners.length === 0) return null;
        return {
          kind: "rows",
          id: block.id,
          title: title ?? KIN_MONEY_HOME.partners,
          all: null,
          nothing: null,
          rows: partners.map((one) =>
            row(one.id, {
              label: one.title,
              line: one.line,
              amounts: one.amounts,
              open: { page: "entries", figure: one.id, label: one.figure },
            }),
          ),
        };
      }
      case "group": {
        if (!("rows" in block)) return null;
        const rows = block.rows.flatMap((one) => rowOf(one) ?? []);
        // Owed says so when nothing is owed either way, as long as there is something to track.
        const owes = block.rows.some(
          (one) => one.hidden !== true && one.type === "figure" && one.of.startsWith("owed."),
        );
        const nothing = owes && !empty && summary !== null ? KIN_MONEY_HOME.nothingOwed : null;
        if (rows.length === 0 && nothing === null) return null;
        return {
          kind: "rows",
          id: block.id,
          title: block.title ?? null,
          all: null,
          rows,
          nothing,
        };
      }
      default:
        return { kind: "unknown", id: block.id, text: KIN_SPACE_WORDS.update };
    }
  };

  const main: Array<KinSpacePart> = [];
  const side: Array<KinSpacePart> = [];
  for (const block of blocks) {
    const part = partOf(block);
    if (part === null) continue;
    (block.column === "side" ? side : main).push(part);
  }
  return {
    state: "ready",
    empty,
    main,
    side,
    asOf: summary?.asOf ?? null,
  };
}
