import { avalonTeamAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { AVALON_READ_COPY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_MONEY, type AvalonMoneyBlock } from "@t3tools/client-runtime/avalon/avalonMoney";
import {
  AVALON_WORK_LOAD_FAILED,
  avalonWorkOffline,
} from "@t3tools/client-runtime/avalon/avalonWork";

import {
  createContext,
  use,
  useEffect,
  useRef,
  type ComponentProps,
  type ComponentRef,
  type ReactNode,
} from "react";
import { View } from "react-native";
import {
  avalonSpaceBankSetup,
  type AvalonSpaceBlock,
  type AvalonSpaceSlot,
} from "@t3tools/contracts";
import { AppText as Text } from "../../components/ui/AppText";
import { AvalonSpaceInlineMenus } from "./AvalonSpaceInline";
import { EmptyState } from "../../components/ui/EmptyState";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonLoading } from "./components/AvalonScreenState";
import { AvalonMoneyHeroSkeleton } from "./components/AvalonSkeletons";
import { useAvalonBankRead } from "./AvalonMoneyHome";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { avalonTabActions, avalonTabFoot, useAvalonTab } from "./components/AvalonTab";
import { AvalonWorkFrame, AvalonWorkStaleNotice } from "./components/AvalonWorkPieces";
import {
  AvalonMoneyReadyPart,
  type AvalonMoneyBankSetup,
  useAvalonMoneyAccess,
  useAvalonMoneyHome,
  useAvalonMoneyMenus,
} from "./AvalonWorkMoney";
import { AvalonWorkSearch } from "./AvalonWorkSearch";
import { retryAvalonAccess } from "./state/avalonClient";
import { avalonSpaceMoneyParts, type AvalonSpaceKit } from "./state/avalonSpaceKit";
import { avalonSpaceMoneySearches } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import {
  refreshAvalonWorkLive,
  useAvalonWork,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";

/**
 * Money's home inside a Space: the same blocks, rows, pages and bar menus as Money's own page.
 * `body` goes in the Space's scroll view (it has none of its own); `menus` and `pull` are that
 * frame's. `searchable` is true once this person may use Money, as Money's page offers its search
 * then. Inline, with no parts of its own, `body` keeps Money's notices: stale, scope and empty.
 */
export function useAvalonSpaceMoneyHome(props: {
  readonly kit: AvalonSpaceKit;
  readonly inline?: {
    readonly actions: boolean;
    readonly showEmpty: boolean;
    /** The page's visible `bankUnread` setup slots. */
    readonly bankSetup: AvalonMoneyBankSetup;
  };
  /** The Money blocks this layout shows, in order. The Space owns choosing them. */
  readonly parts: ReadonlyArray<AvalonMoneyBlock>;
}) {
  const { target } = props.kit;
  // Work's own stream, as Money's page has it: who may read Work, and whether it fell behind.
  const work = useAvalonWork(target);
  const access = useAvalonMoneyAccess(target);
  const ready = work._tag === "ready";
  const allowed = ready && access._tag === "allowed";
  const directory = useAvalonWorkDirectory(target, ready);
  const {
    frame,
    body,
    ready: moneyReady,
  } = useAvalonMoneyHome({
    inline: props.inline,
    target,
    enabled: allowed,
    stale: ready && work.stale,
    seq: ready && !work.stale ? work.live.seq : null,
    names: directory.names,
    parts: props.parts,
  });
  // Only a `bankUnread` slot a read balance hid moves to the menu: never a shown or removed one.
  const placed = props.inline?.bankSetup ?? NO_BANK_SETUP;
  const bankRead = useAvalonBankRead(
    target,
    allowed && access.ownerLevel && (placed.alerts || placed.statement),
  );
  const menus = useAvalonMoneyMenus(
    target,
    !allowed || frame.menusAllowed !== true || props.inline?.actions === false,
    props.inline === undefined ? undefined : bankRead ? placed : NO_BANK_SETUP,
  );
  const refreshAccess = () => {
    retryAvalonAccess(target.environmentId);
    appAtomRegistry.refresh(
      avalonTeamAccessAtom(connectionAtomRuntime, target.environmentId, target.orgId),
    );
    if (work._tag !== "refused") refreshAvalonWorkLive(target);
  };
  // The counts may be what failed, so they are read again with Money's own figures.
  const onRefresh = allowed
    ? () => {
        refreshAvalonWorkLive(target);
        frame.onRefresh();
      }
    : refreshAccess;
  const stopped = (body: ReactNode) => ({
    ready: undefined,
    menus: [] as typeof menus,
    searchable: false,
    pull: { refreshing: false, onRefresh: refreshAccess },
    body,
  });
  if (
    props.inline &&
    (work._tag === "refused" ||
      access._tag === "workRefused" ||
      access._tag === "sectionOff" ||
      access._tag === "refused")
  ) {
    return stopped(null);
  }
  if (work._tag === "refused" || access._tag === "workRefused") {
    return stopped(<EmptyState variant="plain" {...AVALON_MONEY.onlyOwner} />);
  }
  if (access._tag === "sectionOff") {
    return stopped(<EmptyState variant="plain" {...access.notice} />);
  }
  if (access._tag === "refused") {
    return stopped(<EmptyState variant="plain" {...AVALON_MONEY.onlyOwner} />);
  }
  if (work._tag === "offline") {
    return stopped(<EmptyState variant="plain" {...avalonWorkOffline("money")} />);
  }
  if (work._tag === "failed" || access._tag === "failed") {
    return stopped(
      <AvalonLoadFailed
        title={AVALON_WORK_LOAD_FAILED}
        cause={access._tag === "failed" ? access.cause : null}
        onRetry={refreshAccess}
      />,
    );
  }
  if (work._tag === "loading" || access._tag === "pending") {
    return stopped(
      <AvalonLoading
        label={props.kit.m(AVALON_READ_COPY.loading)}
        onRetry={refreshAccess}
        skeleton={<AvalonMoneyHeroSkeleton />}
      />,
    );
  }
  return {
    ready: moneyReady,
    menus,
    searchable: true,
    pull: { refreshing: frame.refreshing, onRefresh },
    body:
      props.parts.length === 0 && props.inline === undefined ? null : (
        <>
          {frame.stale ? (
            <AvalonWorkStaleNotice
              environmentId={target.environmentId}
              onRetry={onRefresh}
              readAt={frame.readAt ?? null}
            />
          ) : null}
          {body}
        </>
      ),
  };
}

const NO_BANK_SETUP: AvalonMoneyBankSetup = { alerts: false, statement: false };

type MoneyParts = ReadonlyMap<string, AvalonMoneyBlock | null>;
const SpaceMoney = createContext<{
  readonly first: string;
  readonly slots: MoneyParts;
  readonly money: ReturnType<typeof useAvalonSpaceMoneyHome>;
} | null>(null);

type FrameProps = Pick<
  ComponentProps<typeof AvalonWorkFrame>,
  "title" | "onBack" | "actions" | "menus" | "search" | "form" | "showTop" | "pull" | "children"
> & { readonly kit: AvalonSpaceKit };

/** Subscribe once per Space, even when several Money sections are mixed into its page. */
export function AvalonSpaceFrame({
  kit,
  parts,
  ...frame
}: FrameProps & { readonly parts: readonly AvalonSpaceBlock[] }) {
  const slots = avalonSpaceMoneyParts(parts, kit.view.ownerLevel);
  const first = slots.keys().next().value;
  return first === undefined ? (
    <AvalonWorkFrame {...frame} />
  ) : (
    <MoneySlotsFrame
      {...frame}
      kit={kit}
      slots={slots}
      first={first}
      bankSetup={avalonSpaceBankSetup(parts)}
      searches={avalonSpaceMoneySearches(parts, kit.view.ownerLevel)}
    />
  );
}

function MoneySlotsFrame({
  kit,
  slots,
  first,
  bankSetup,
  searches,
  ...frame
}: FrameProps & {
  first: string;
  slots: MoneyParts;
  bankSetup: AvalonMoneyBankSetup;
  searches: boolean;
}) {
  const parts = [...slots.values()];
  const money = useAvalonSpaceMoneyHome({
    kit,
    parts: [],
    inline: {
      actions: parts.includes(null),
      showEmpty: parts.some((part) => part === "owed" || part === "look" || part === "ledgers"),
      bankSetup,
    },
  });
  const pull = {
    refreshing: money.pull.refreshing || frame.pull?.refreshing === true,
    onRefresh: () => {
      frame.pull?.onRefresh();
      money.pull.onRefresh();
    },
  };
  // A page whose lists share a search keeps it; otherwise Money's own search is its one search,
  // once the page shows Money's rows: a set-up action alone has nothing for it to find.
  const moneySearch =
    searches && money.searchable && frame.search === undefined && kit.openKey === null;
  return (
    <SpaceMoney value={{ first, money, slots }}>
      {moneySearch ? (
        <AvalonSpaceMoneySearchFrame target={kit.target} bar={frame} pull={pull}>
          {frame.children}
        </AvalonSpaceMoneySearchFrame>
      ) : (
        <AvalonWorkFrame {...frame} pull={pull} />
      )}
    </SpaceMoney>
  );
}

/** Money's page searches from its bar; a Space showing Money has the same search, behind the same gate. */
export function AvalonSpaceMoneySearchFrame(props: {
  readonly target: AvalonWorkTarget;
  readonly bar: Pick<FrameProps, "title" | "onBack" | "actions" | "menus" | "showTop">;
  readonly pull: { readonly refreshing: boolean; readonly onRefresh: () => void };
  readonly children: ReactNode;
}) {
  const { bar, pull } = props;
  const tab = useAvalonTab();
  const scroll = useRef<ComponentRef<typeof AvalonScrollView>>(null);
  const { showTop } = bar;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the native scroll view so a layout problem, drawn at the top, isn't left out of sight
  useEffect(() => {
    if (showTop) scroll.current?.scrollTo({ y: 0, animated: true });
  }, [showTop]);
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AvalonWorkSearch
        {...props.target}
        inline={{
          header: {
            title: bar.title,
            ...(bar.onBack ? { onBack: bar.onBack } : {}),
            actions: avalonTabActions(tab, bar.actions ?? []),
            ...(bar.menus ? { menus: bar.menus } : {}),
          },
          refreshing: pull.refreshing,
          onRefresh: pull.onRefresh,
          bottomClearance: tab?.bottomClearance ?? 0,
        }}
      >
        <AvalonScrollView
          ref={scroll}
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />
          }
          contentContainerStyle={{
            paddingTop: 8,
            paddingBottom: avalonTabFoot(tab?.bottomClearance ?? 0),
            gap: 16,
          }}
        >
          <View className="gap-4 px-4">{props.children}</View>
        </AvalonScrollView>
      </AvalonWorkSearch>
    </View>
  );
}

/** The Money space hidden from this reader says why as Money does, never as a missing space. */
export function AvalonSpaceMoneyRefused(props: {
  readonly target: AvalonWorkTarget;
  readonly fallback: ReactNode;
}) {
  const access = useAvalonMoneyAccess(props.target);
  if (access._tag === "sectionOff") return <EmptyState variant="plain" {...access.notice} />;
  if (access._tag === "refused" || access._tag === "workRefused")
    return <EmptyState variant="plain" {...AVALON_MONEY.onlyOwner} />;
  return props.fallback;
}

export function AvalonSpaceMoneySlot({ block }: { block: AvalonSpaceSlot }) {
  const scope = use(SpaceMoney);
  const part = scope?.slots.get(block.id);
  if (!scope || part === undefined) return null;
  const { money, first } = scope;
  const ready = money.ready;
  return (
    <>
      {first === block.id ? money.body : null}
      {!ready ? null : part !== null ? (
        <AvalonMoneyReadyPart {...ready} block={block} part={part} />
      ) : money.menus.length === 0 ? null : (
        <View className="gap-2">
          {block.title && (
            <Text accessibilityRole="header" textRole="headline">
              {block.title}
            </Text>
          )}
          <View className="flex-row flex-wrap gap-x-2">
            <AvalonSpaceInlineMenus menus={money.menus} />
          </View>
        </View>
      )}
    </>
  );
}
