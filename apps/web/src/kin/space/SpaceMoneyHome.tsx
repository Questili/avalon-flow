import { kinTeamAccessAtom } from "@t3tools/client-runtime/kin/kinAccess";
import {
  KIN_MONEY,
  type KinListOpen,
  type KinMoneyBlock,
} from "@t3tools/client-runtime/kin/kinMoney";
import { KIN_WORK_LOAD_FAILED, kinWorkOffline } from "@t3tools/client-runtime/kin/kinWork";
import { kinSpaceMoneyParts } from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import type { KinWorkLive } from "@t3tools/client-runtime/kin/kinWorkStream";
import {
  KIN_SPACE_MONEY_OWNER_PARTS,
  kinSpaceBankSetup,
  kinSpaceVisibleBlocks,
  type KinRecordKey,
  type KinSpaceSlot,
} from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState, type ReactNode } from "react";
import { SearchIcon } from "lucide-react";
import { KIN_WORK_HOME } from "@t3tools/client-runtime/kin/kinWorkHome";
import { Button } from "../../components/ui/button";
import { KinLazy } from "../KinLazy";
import { KinSearchDialog } from "../kinPlacePanels";
import { openKinSettings } from "../kinSettingsAddress";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { retryKinAccess } from "../kinClient";
import {
  KinMoneyActions,
  KinMoneyHome,
  KinMoneyNotice,
  useKinMoneyAccess,
  type KinMoneyShared,
} from "../KinWorkMoney";
import { KinLoadFailed } from "../KinWorkParts";
import {
  KIN_PLACE_PATH,
  kinRecordPlace,
  kinSearchOf,
  kinSearchHitPlace,
  type KinPlaceDialog,
  type KinRecordWhere,
} from "../kinPlaces";
import { useKinLists } from "../useKinMoney";
import {
  kinWorkLiveAtom,
  useKinWork,
  useKinWorkDirectory,
  type KinWorkTarget,
} from "../useKinWork";
import { BlockHeader } from "./BlockHeader";
import type { Kit } from "./kit";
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
function moneyPlacement(kit: Kit, block: KinSpaceSlot, ownerLevel: boolean) {
  const page = kit.view.body.pages.find((one) =>
    kinSpaceVisibleBlocks(one.blocks).some((item) => item.id === block.id),
  );
  if (!page) return null;
  const entries = [...kinSpaceMoneyParts(page.blocks, ownerLevel)];
  const lead = entries.find(([, part]) => part !== null) ?? entries[0];
  const shared: KinMoneyShared = {
    lead: lead?.[0] === block.id,
    parts: entries.flatMap(([, part]) => (part ? [part] : [])),
  };
  return { shared, bank: ownerLevel ? kinSpaceBankSetup(page.blocks) : NO_BANK };
}

/**
 * Money's own pages, opened from a Space: the same addresses Money's page opens. Each is pushed one
 * step over the Space, so its Back (and closing it) comes back here, not to Money's page.
 */
export function useMoneyOpens(target: KinWorkTarget, replaceForm = false) {
  const navigate = useNavigate();
  const params = { environmentId: target.environmentId, orgId: target.orgId };
  const page = (record: KinRecordWhere) =>
    void navigate({
      to: KIN_PLACE_PATH.money,
      params,
      search: kinSearchOf(record),
      state: { kinDepth: 1 },
    });
  return {
    page,
    // The filter behind a figure rides in the history state, which Money's page starts the list with.
    list: (open: KinListOpen) =>
      void navigate({
        to: KIN_PLACE_PATH.money,
        params,
        search: kinSearchOf({ list: open.list }),
        state: { kinDepth: 1, kinMoneyList: open },
      }),
    entry: (key: KinRecordKey) =>
      void navigate({
        ...kinRecordPlace({ kind: "entry", key }),
        params,
        replace: replaceForm,
        state: { kinTasks: 1 },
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
  readonly target: KinWorkTarget;
  readonly fallback: ReactNode;
}) {
  const access = useKinMoneyAccess(props.target, { waitForMe: true });
  if (access._tag === "sectionOff") return <KinMoneyNotice notice={access.notice} />;
  if (access._tag === "refused" || access._tag === "workRefused")
    return <KinMoneyNotice notice={KIN_MONEY.onlyOwner} />;
  return props.fallback;
}

export function SpaceMoneyHome(props: {
  readonly kit: Kit;
  readonly parts: ReadonlyArray<KinMoneyBlock>;
  readonly block?: KinSpaceSlot | undefined;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const { target } = props.kit;
  // Work's own stream, as Money's page has it: who may read Work, and whether it fell behind.
  const work = useKinWork(target);
  const access = useKinMoneyAccess(target, { waitForMe: true });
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
      (!ownerLevel && KIN_SPACE_MONEY_OWNER_PARTS.some((id) => id === part)))
  )
    return null;
  const placement = block ? moneyPlacement(kit, block, ownerLevel) : null;
  // Offline or failed is said once on the page, by its lead slot.
  const quiet = placement !== null && !placement.shared.lead;
  const retryAccess = () => {
    retryKinAccess(target.environmentId);
    appAtomRegistry.refresh(
      kinTeamAccessAtom(connectionAtomRuntime, target.environmentId, target.orgId),
    );
    appAtomRegistry.refresh(kinWorkLiveAtom(target));
  };
  if (work._tag === "refused" || access._tag === "workRefused")
    return <KinMoneyNotice notice={KIN_MONEY.onlyOwner}>{props.children}</KinMoneyNotice>;
  if (access._tag === "sectionOff")
    return <KinMoneyNotice notice={access.notice}>{props.children}</KinMoneyNotice>;
  if (access._tag === "refused")
    return <KinMoneyNotice notice={KIN_MONEY.onlyOwner}>{props.children}</KinMoneyNotice>;
  if (work._tag === "offline")
    return quiet ? null : (
      <KinMoneyNotice notice={kinWorkOffline("money")}>{props.children}</KinMoneyNotice>
    );
  if (work._tag === "failed" || access._tag === "failed") {
    return quiet ? null : (
      <SpaceMoneyShell inline={block !== undefined} extras={props.children}>
        <KinLoadFailed
          what={KIN_WORK_LOAD_FAILED}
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
  readonly parts: ReadonlyArray<KinMoneyBlock>;
  readonly block?: KinSpaceSlot | undefined;
  readonly shared: KinMoneyShared | undefined;
  readonly stale: boolean;
  readonly children?: ReactNode;
}) {
  const { target } = props.kit;
  const opens = useMoneyOpens(target);
  const directory = useKinWorkDirectory(target, true);
  const lists = useKinLists(target, { enabled: true, money: true });
  const where = `${target.environmentId}:${target.orgId}:${props.kit.view.space}`;
  return (
    <KinMoneyHome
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
        retryKinAccess(target.environmentId);
        appAtomRegistry.refresh(
          kinTeamAccessAtom(connectionAtomRuntime, target.environmentId, target.orgId),
        );
        appAtomRegistry.refresh(kinWorkLiveAtom(target));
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
    </KinMoneyHome>
  );
}

/**
 * Money's ways in for the Space's header, as on Money's page: set-up, Ask its agent and Add, with
 * the forms they open. A saved invoice or expense opens on Money's page.
 */
export function SpaceMoneyActions(props: {
  readonly kit: Kit;
  readonly dialog?: KinPlaceDialog | null;
  readonly onDialog?: (next: KinPlaceDialog | null) => void;
}) {
  const { target } = props.kit;
  const work = useKinWork(target);
  const access = useKinMoneyAccess(target, { waitForMe: true });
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
  readonly live: KinWorkLive;
  readonly inline?: boolean;
  readonly bank?: { readonly alerts: boolean; readonly statement: boolean };
  readonly stale: boolean;
  readonly dialog: KinPlaceDialog | null;
  readonly onDialog: (next: KinPlaceDialog | null) => void;
}) {
  const { target } = props.kit;
  const opens = useMoneyOpens(target, props.dialog !== null);
  const lists = useKinLists(target, { enabled: true, money: true });
  const navigate = useNavigate();
  const router = useRouter();
  const [searching, setSearching] = useState(false);
  return (
    <>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={KIN_WORK_HOME.search}
        onClick={() => setSearching(true)}
      >
        <SearchIcon />
      </Button>
      {searching ? (
        <KinLazy fallback={null} onDismiss={() => setSearching(false)}>
          <KinSearchDialog
            {...target}
            initialText=""
            onClose={() => setSearching(false)}
            onOpen={(hit) => {
              setSearching(false);
              const place = kinSearchHitPlace(hit);
              if (place === null) openKinSettings(router.history, "memory", hit.title);
              else
                void navigate({
                  ...place,
                  params: { environmentId: target.environmentId, orgId: target.orgId },
                  state: { kinRecordPushed: true },
                });
            }}
          />
        </KinLazy>
      ) : null}
      <KinMoneyActions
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
