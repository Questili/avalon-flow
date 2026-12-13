import { kinTeamAccessAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { KIN_READ_COPY } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_MONEY, type KinMoneyBlock } from "@t3tools/client-runtime/kin/kinMoney";
import {
  KIN_WORK_LOAD_FAILED,
  kinWorkOffline,
  kinWorkOnlyOwner,
} from "@t3tools/client-runtime/kin/kinWork";

import { EmptyState } from "../../components/ui/EmptyState";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { KinLoading } from "./components/KinScreenState";
import { KinMoneyHeroSkeleton } from "./components/KinSkeletons";
import { KinWorkStaleNotice } from "./components/KinWorkPieces";
import { useKinMoneyAccess, useKinMoneyHome, useKinMoneyMenus } from "./KinWorkMoney";
import { retryKinAccess } from "./state/kinClient";
import type { KinSpaceKit } from "./state/kinSpaceKit";
import { refreshKinWorkLive, useKinWork, useKinWorkDirectory } from "./state/useKinWork";

/**
 * Money's home inside a Space: the same blocks, rows, pages and bar menus as Money's own page.
 * `body` goes in the Space's scroll view (it has none of its own); `menus` and `pull` are that
 * frame's. `searchable` is true once this person may use Money, as Money's page offers its search
 * then.
 */
export function useKinSpaceMoneyHome(props: {
  readonly kit: KinSpaceKit;
  /** The Money blocks this layout shows, in order. The Space owns choosing them. */
  readonly parts: ReadonlyArray<KinMoneyBlock>;
}) {
  const { target } = props.kit;
  // Work's own stream, as Money's page has it: who may read Work, and whether it fell behind.
  const work = useKinWork(target);
  const access = useKinMoneyAccess(target);
  const ready = work._tag === "ready";
  const allowed = ready && access._tag === "allowed";
  const directory = useKinWorkDirectory(target, ready);
  const { frame, body } = useKinMoneyHome({
    target,
    enabled: allowed,
    stale: ready && work.stale,
    seq: ready && !work.stale ? work.live.seq : null,
    names: directory.names,
    parts: props.parts,
  });
  const menus = useKinMoneyMenus(target, !allowed || frame.menusAllowed !== true);
  const refreshAccess = () => {
    retryKinAccess(target.environmentId);
    appAtomRegistry.refresh(
      kinTeamAccessAtom(connectionAtomRuntime, target.environmentId, target.orgId),
    );
    if (work._tag !== "refused") refreshKinWorkLive(target);
  };
  // The counts may be what failed, so they are read again with Money's own figures.
  const onRefresh = allowed
    ? () => {
        refreshKinWorkLive(target);
        frame.onRefresh();
      }
    : refreshAccess;
  if (work._tag === "refused" || access._tag === "workRefused") {
    return {
      menus: [],
      searchable: false,
      pull: { refreshing: false, onRefresh: refreshAccess },
      body: <EmptyState variant="plain" {...kinWorkOnlyOwner("money")} />,
    };
  }
  if (access._tag === "sectionOff") {
    return {
      menus: [],
      searchable: false,
      pull: { refreshing: false, onRefresh: refreshAccess },
      body: <EmptyState variant="plain" {...access.notice} />,
    };
  }
  if (access._tag === "refused") {
    return {
      menus: [],
      searchable: false,
      pull: { refreshing: false, onRefresh: refreshAccess },
      body: <EmptyState variant="plain" {...KIN_MONEY.onlyOwner} />,
    };
  }
  if (work._tag === "offline") {
    return {
      menus: [],
      searchable: false,
      pull: { refreshing: false, onRefresh: refreshAccess },
      body: <EmptyState variant="plain" {...kinWorkOffline("money")} />,
    };
  }
  if (work._tag === "failed" || access._tag === "failed") {
    return {
      menus: [],
      searchable: false,
      pull: { refreshing: false, onRefresh: refreshAccess },
      body: (
        <KinLoadFailed
          title={KIN_WORK_LOAD_FAILED}
          cause={access._tag === "failed" ? access.cause : null}
          onRetry={refreshAccess}
        />
      ),
    };
  }
  if (work._tag === "loading" || access._tag === "pending") {
    return {
      menus: [],
      searchable: false,
      pull: { refreshing: false, onRefresh: refreshAccess },
      body: (
        <KinLoading
          label={props.kit.m(KIN_READ_COPY.loading)}
          onRetry={refreshAccess}
          skeleton={<KinMoneyHeroSkeleton />}
        />
      ),
    };
  }
  return {
    menus,
    searchable: true,
    pull: { refreshing: frame.refreshing, onRefresh },
    body:
      props.parts.length === 0 ? null : (
        <>
          {frame.stale ? (
            <KinWorkStaleNotice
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
