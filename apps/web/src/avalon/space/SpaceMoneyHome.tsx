import { avalonTeamAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import {
  AVALON_MONEY,
  type AvalonListOpen,
  type AvalonMoneyBlock,
} from "@t3tools/client-runtime/avalon/avalonMoney";
import {
  AVALON_WORK_LOAD_FAILED,
  avalonWorkOffline,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonSpaceMoneyParts } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import type { AvalonWorkLive } from "@t3tools/client-runtime/avalon/avalonWorkStream";
import {
  AVALON_SPACE_MONEY_OWNER_PARTS,
  avalonSpaceBankSetup,
  avalonSpaceVisibleBlocks,
  type AvalonRecordKey,
  type AvalonSpaceSlot,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { retryAvalonAccess } from "../avalonClient";
import {
  AvalonMoneyActions,
  AvalonMoneyHome,
  AvalonMoneyNotice,
  useAvalonMoneyAccess,
  type AvalonMoneyShared,
} from "../AvalonWorkMoney";
import { AvalonLoadFailed } from "../AvalonWorkParts";
import {
  AVALON_PLACE_PATH,
  avalonRecordPlace,
  avalonSearchOf,
  type AvalonPlaceDialog,
  type AvalonRecordWhere,
} from "../avalonPlaces";
import { useAvalonLists } from "../useAvalonMoney";
import {
  avalonWorkLiveAtom,
  useAvalonWork,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "../useAvalonWork";
import { BlockHeader } from "./BlockHeader";
import type { Kit } from "./kit";
import { SpaceSearchAll } from "./SpaceSearchAll";
import { SpaceRowSkeletons } from "./surfaces";

/**
 * Where Money's home was scrolled when one of its rows opened a page, per company and space. A module value,
 * because the Space unmounts while Money's page is open and Back mounts it fresh.
 */
const scrolled = new Map<string, number>();

const noop = () => {};

const FALLBACK_SCROLL =
  "@container min-h-0 flex-1 overflow-y-auto overscroll-contain pb-8 scrollbar-gutter-both";
const FALLBACK_PAGE = "mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 pt-4 @4xl:gap-6 lg:px-6";

const NO_BANK = { alerts: false, statement: false } as const;

/**
 * What a Money slot shares with the Money slots this reader sees on its page: the first past
 * Money's actions leads, saying once what each would repeat, and Money's actions take over a setup
 * action placed only until a balance is read. Null when the slot is on no page of the Space.
 */
function moneyPlacement(kit: Kit, block: AvalonSpaceSlot, ownerLevel: boolean) {
  const page = kit.view.body.pages.find((one) =>
    avalonSpaceVisibleBlocks(one.blocks).some((item) => item.id === block.id),
  );
  if (!page) return null;
  const entries = [...avalonSpaceMoneyParts(page.blocks, ownerLevel)];
  const lead = entries.find(([, part]) => part !== null) ?? entries[0];
  const shared: AvalonMoneyShared = {
    lead: lead?.[0] === block.id,
    parts: entries.flatMap(([, part]) => (part ? [part] : [])),
  };
  return { shared, bank: ownerLevel ? avalonSpaceBankSetup(page.blocks) : NO_BANK };
}

/**
 * Money's own pages, opened from a Space: the same addresses Money's page opens. Each is pushed one
 * step over the Space, so its Back (and closing it) comes back here, not to Money's page.
 */
export function useMoneyOpens(target: AvalonWorkTarget, replaceForm = false) {
  const navigate = useNavigate();
  const params = { environmentId: target.environmentId, orgId: target.orgId };
  const page = (record: AvalonRecordWhere) =>
    void navigate({
      to: AVALON_PLACE_PATH.money,
      params,
      search: avalonSearchOf(record),
      state: { avalonDepth: 1 },
    });
  return {
    page,
    // The filter behind a figure rides in the history state, which Money's page starts the list with.
    list: (open: AvalonListOpen) =>
      void navigate({
        to: AVALON_PLACE_PATH.money,
        params,
        search: avalonSearchOf({ list: open.list }),
        state: { avalonDepth: 1, avalonMoneyList: open },
      }),
    entry: (key: AvalonRecordKey) =>
      void navigate({
        ...avalonRecordPlace({ kind: "entry", key }),
        params,
        replace: replaceForm,
        state: { avalonTasks: 1 },
      }),
  };
}

function SpaceMoneyShell(props: {
  readonly inline: boolean;
  readonly extras?: ReactNode;
  readonly children: ReactNode;
}) {
  if (props.inline) return props.children;
  const hasExtras = props.extras !== undefined && props.extras !== null && props.extras !== false;
  return (
    <div className={FALLBACK_SCROLL}>
      <div className={FALLBACK_PAGE}>
        {hasExtras ? <div className="flex flex-col gap-6">{props.extras}</div> : null}
        {props.children}
      </div>
    </div>
  );
}

/**
 * Money's home as a Space's content: the same blocks and rows as Money's page, opening the same
 * pages. It scrolls by itself, so it goes in a flex column below the Space's header. `parts` are the
 * blocks shown; `children` are the Space's other blocks, drawn above the ledger tabs.
 */
/** The Money space hidden from this reader says why as Money does, never as a missing space. */
export function SpaceMoneyRefused(props: {
  readonly target: AvalonWorkTarget;
  readonly fallback: ReactNode;
}) {
  const access = useAvalonMoneyAccess(props.target, { waitForMe: true });
  if (access._tag === "sectionOff") return <AvalonMoneyNotice notice={access.notice} />;
  if (access._tag === "refused" || access._tag === "workRefused")
    return <AvalonMoneyNotice notice={AVALON_MONEY.onlyOwner} />;
  return props.fallback;
}

export function SpaceMoneyHome(props: {
  readonly kit: Kit;
  readonly parts: ReadonlyArray<AvalonMoneyBlock>;
  readonly block?: AvalonSpaceSlot | undefined;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const { target } = props.kit;
  // Work's own stream, as Money's page has it: who may read Work, and whether it fell behind.
  const work = useAvalonWork(target);
  const access = useAvalonMoneyAccess(target, { waitForMe: true });
  const { block, kit } = props;
  const part = props.parts[0];
  const ownerLevel =
    kit.view.ownerLevel !== false && (access._tag !== "allowed" || access.ownerLevel);
  if (
    block &&
    (work._tag === "refused" ||
      access._tag === "workRefused" ||
      access._tag === "sectionOff" ||
      access._tag === "refused" ||
      (!ownerLevel && AVALON_SPACE_MONEY_OWNER_PARTS.some((id) => id === part)))
  )
    return null;
  const placement = block ? moneyPlacement(kit, block, ownerLevel) : null;
  // Offline or failed is said once on the page, by its lead slot.
  const quiet = placement !== null && !placement.shared.lead;
  const retryAccess = () => {
    retryAvalonAccess(target.environmentId);
    appAtomRegistry.refresh(
      avalonTeamAccessAtom(connectionAtomRuntime, target.environmentId, target.orgId),
    );
    appAtomRegistry.refresh(avalonWorkLiveAtom(target));
  };
  if (work._tag === "refused" || access._tag === "workRefused")
    return <AvalonMoneyNotice notice={AVALON_MONEY.onlyOwner}>{props.children}</AvalonMoneyNotice>;
  if (access._tag === "sectionOff")
    return <AvalonMoneyNotice notice={access.notice}>{props.children}</AvalonMoneyNotice>;
  if (access._tag === "refused")
    return <AvalonMoneyNotice notice={AVALON_MONEY.onlyOwner}>{props.children}</AvalonMoneyNotice>;
  if (work._tag === "offline")
    return quiet ? null : (
      <AvalonMoneyNotice notice={avalonWorkOffline("money")}>{props.children}</AvalonMoneyNotice>
    );
  if (work._tag === "failed" || access._tag === "failed") {
    return quiet ? null : (
      <SpaceMoneyShell inline={block !== undefined} extras={props.children}>
        <AvalonLoadFailed
          what={AVALON_WORK_LOAD_FAILED}
          cause={access._tag === "failed" ? access.cause : null}
          onRetry={retryAccess}
          className="w-full"
        />
      </SpaceMoneyShell>
    );
  }
  if (work._tag === "loading" || access._tag === "pending") {
    return (
      <SpaceMoneyShell inline={block !== undefined} extras={props.children}>
        <div role="status" aria-label={gt`Loading Money`}>
          <SpaceRowSkeletons />
        </div>
      </SpaceMoneyShell>
    );
  }
  const content =
    block?.slot === "moneyActions" ? (
      <div className="flex flex-wrap items-center gap-2">
        <SpaceMoneyActionsReady
          kit={kit}
          live={work.live}
          stale={work.stale}
          inline
          bank={placement?.bank ?? NO_BANK}
          dialog={kit.form === "invoice" || kit.form === "expense" ? kit.form : null}
          onDialog={kit.close ?? noop}
        />
      </div>
    ) : (
      <SpaceMoneyReady {...props} shared={placement?.shared} stale={work.stale} />
    );
  // Money's own blocks carry the title in their heading; actions and ledgers have none to carry it.
  return block?.title && (part === undefined || part === "ledgers") ? (
    <>
      <BlockHeader block={block} kit={kit} />
      {content}
    </>
  ) : (
    content
  );
}

function SpaceMoneyReady(props: {
  readonly kit: Kit;
  readonly parts: ReadonlyArray<AvalonMoneyBlock>;
  readonly block?: AvalonSpaceSlot | undefined;
  readonly shared: AvalonMoneyShared | undefined;
  readonly stale: boolean;
  readonly children?: ReactNode;
}) {
  const { target } = props.kit;
  const opens = useMoneyOpens(target);
  const directory = useAvalonWorkDirectory(target, true);
  const lists = useAvalonLists(target, { enabled: true, money: true });
  const where = `${target.environmentId}:${target.orgId}:${props.kit.view.space}`;
  return (
    <AvalonMoneyHome
      {...target}
      stale={props.stale}
      names={directory.names}
      parts={props.parts}
      block={props.block}
      shared={props.shared}
      lists={lists}
      onOpenList={opens.list}
      onOpenKey={opens.entry}
      onOpenPage={(money, figure) =>
        opens.page(figure === undefined ? { money } : { money, figure })
      }
      onDates={() => opens.page({ dates: true })}
      onRefresh={() => {
        retryAvalonAccess(target.environmentId);
        appAtomRegistry.refresh(
          avalonTeamAccessAtom(connectionAtomRuntime, target.environmentId, target.orgId),
        );
        appAtomRegistry.refresh(avalonWorkLiveAtom(target));
        lists.refresh();
      }}
      scroll={{
        remember: (top) => {
          if (top === null) scrolled.delete(where);
          else scrolled.set(where, top);
        },
        take: () => {
          const top = scrolled.get(where) ?? null;
          scrolled.delete(where);
          return top;
        },
      }}
    >
      {props.children}
    </AvalonMoneyHome>
  );
}

/**
 * Money's ways in for the Space's header, as on Money's page: set-up, Ask its agent and Add, with
 * the forms they open. A saved invoice or expense opens on Money's page.
 */
export function SpaceMoneyActions(props: {
  readonly kit: Kit;
  readonly dialog?: AvalonPlaceDialog | null;
  readonly onDialog?: (next: AvalonPlaceDialog | null) => void;
}) {
  const { target } = props.kit;
  const work = useAvalonWork(target);
  const access = useAvalonMoneyAccess(target, { waitForMe: true });
  if (work._tag !== "ready" || access._tag !== "allowed") return null;
  return (
    <SpaceMoneyActionsReady
      kit={props.kit}
      live={work.live}
      stale={work.stale}
      dialog={props.dialog ?? null}
      onDialog={props.onDialog ?? noop}
    />
  );
}

function SpaceMoneyActionsReady(props: {
  readonly kit: Kit;
  readonly live: AvalonWorkLive;
  readonly inline?: boolean;
  readonly bank?: { readonly alerts: boolean; readonly statement: boolean };
  readonly stale: boolean;
  readonly dialog: AvalonPlaceDialog | null;
  readonly onDialog: (next: AvalonPlaceDialog | null) => void;
}) {
  const { target } = props.kit;
  const opens = useMoneyOpens(target, props.dialog !== null);
  const lists = useAvalonLists(target, { enabled: true, money: true });
  return (
    <>
      <SpaceSearchAll target={target} />
      <AvalonMoneyActions
        {...target}
        live={props.live}
        inline={props.inline === true}
        stale={props.stale}
        spaceBank={props.bank}
        lists={lists}
        onOpenKey={opens.entry}
        dialog={props.dialog}
        onDialog={props.onDialog}
      />
    </>
  );
}
