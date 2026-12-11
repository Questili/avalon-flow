import type { KinReadState } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinWorkListsMoved } from "@t3tools/client-runtime/kin/kinWorkStream";
import { useNavigate } from "@tanstack/react-router";

import { useMediaQuery } from "../hooks/useMediaQuery";
import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { retryKinAccess } from "./kinClient";
import { KinNeedsYou } from "./KinNeedsYou";
import { useKinNextTaskCode } from "./kinNextCode";
import { kinPlaceOfRecord } from "./kinPlaces";
import { SPACE_CANVAS, SPACE_VARS } from "./space/surfaces";
import { useKinMyDueTasks } from "./useKinPlaces";
import { kinWorkLiveAtom, useKinWork, useKinWorkDirectory, type KinWorkTarget } from "./useKinWork";

const WAITING_FOR_WORK = { records: null, state: { _tag: "loading" }, retry: () => {} } as const;

/**
 * A wide window with no chat open: what needs you today, the same rows Tasks leads with. For a
 * teammate that is what is on them. Until Work answers it says where the read stands, with Try
 * again; the fallback stands in only where this person can't read Work.
 */
export function KinToday(props: KinWorkTarget & { readonly fallback: React.ReactNode }) {
  const { environmentId, orgId } = props;
  const navigate = useNavigate();
  const state = useKinWork(props);
  const ready = state._tag === "ready";
  const directory = useKinWorkDirectory(props, ready);
  const mine = useKinMyDueTasks(
    props,
    ready ? directory.names.me : null,
    ready && !state.stale ? kinWorkListsMoved(state.live, ["work"]) : null,
  );
  // A phone's Chats keeps Today mounted but hidden, and nothing on it can be tapped there.
  const shown = useMediaQuery("md");
  useKinNextTaskCode(ready && !state.stale && shown);
  // Someone the host keeps from Work gets the fallback; a device whose sign-in can't read it is told.
  if (state._tag === "refused" && state.device !== true) return props.fallback;
  const params = { environmentId, orgId };
  // A held Work that can't be brought up to date can't start your due tasks' first read: that
  // waits on Work, so Work's failure shows and its Try again is the one that helps.
  const blocked = ready && state.stale && mine.records === null;
  const workState: KinReadState = !ready ? state : blocked ? { _tag: "failed" } : { _tag: "ready" };
  return (
    <div className={cn("min-h-full w-full self-start", SPACE_CANVAS)} style={SPACE_VARS}>
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-2.5 px-5 py-4">
        <KinNeedsYou
          environmentId={environmentId}
          orgId={orgId}
          directory={directory}
          // Nothing else is read until Work is.
          mine={ready && !blocked ? mine : WAITING_FOR_WORK}
          work={{
            state: workState,
            retry: () => {
              retryKinAccess(environmentId);
              appAtomRegistry.refresh(kinWorkLiveAtom({ environmentId, orgId }));
            },
          }}
          onOpenTask={(task) =>
            void navigate({ to: "/kin/$environmentId/$orgId/tasks", params, search: { task } })
          }
          onOpenList={(open) =>
            kinPlaceOfRecord({ list: open.list }) === "money"
              ? void navigate({
                  to: "/kin/$environmentId/$orgId/money",
                  params,
                  search: { list: open.list },
                })
              : void navigate({
                  to: "/kin/$environmentId/$orgId/list/$list",
                  params: { ...params, list: open.list },
                })
          }
          // The count row goes straight to what Money wants looked at; Back comes back here.
          onOpenMoney={(look) =>
            void navigate({
              to: "/kin/$environmentId/$orgId/money",
              params,
              search: look ? { money: "look" } : {},
            })
          }
        />
      </div>
    </div>
  );
}
