import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { useKinLiveViewer } from "@t3tools/client-runtime/kin/react/kinHookApp";
import {
  kinPlaceOf,
  kinPlaceTabs,
  kinSpacePlaces,
} from "@t3tools/client-runtime/kin/engine/places";
import type { KinChatOpensIn } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";

import { retryKinAccess } from "../kinClient";
import { kinHookApp } from "../kinHookApp";
import { useNowMinuteMs } from "../useKinClock";
import { useKinHostAt } from "../useKinHost";
import { useKinOpenSpaceWaits } from "../useKinSidebarAttention";
import { useKinCompanyCountry, useKinHomeCurrency } from "../useKinCompany";
import { useKinWorkDirectory, type KinWorkTarget } from "../useKinWork";
import { EngineGonePage } from "./EngineArchived";
import { EngineAskPeople } from "./EngineAskPeople";
import { EngineManageMenu } from "./EngineManage";
import {
  LiveListRead,
  useKinEngineAct,
  useKinEnginePage,
  type EngineHost,
  type EngineOpening,
} from "./engineHost";
import { kinEngineShownAtom } from "./kinEngineHooks";
import { EnginePage, type EnginePageState } from "./EnginePage";

interface Opening {
  readonly space: string;
  readonly screen: string | undefined;
  readonly record: string | null;
  readonly opensIn: KinChatOpensIn;
  readonly onOpen: (record: string | null, how?: EngineOpening) => void;
  readonly onLeave: (record: string) => void;
  /** What just went live from here with nobody but owners in it. */
  readonly asks: ReadonlyArray<string>;
  readonly onAsked: () => void;
  /** The record the open one was opened from. */
  readonly under: string | undefined;
  readonly onTab: (tab: { readonly space: string; readonly screen?: string }) => void;
}

/** A Space as its host has it. Another person signing in here starts it afresh. */
export function LiveEnginePage(props: KinWorkTarget & Opening) {
  const { viewer } = useKinLiveViewer(kinHookApp, props);
  return <ViewerPage key={JSON.stringify([viewer, props.space, props.screen])} {...props} />;
}

function ViewerPage(props: KinWorkTarget & Opening) {
  const { environmentId, orgId, screen, record, onOpen } = props;
  const target = { environmentId, orgId };
  const { spaces } = useAtomValue(kinEngineShownAtom(target));
  const { bySpace } = useKinOpenSpaceWaits(target);
  const found = kinPlaceOf(kinSpacePlaces(spaces), props.space);
  // The holder's address, for someone who can open only a part of it, is that part.
  const space =
    found === undefined || found.spaces.some((one) => one.space === props.space)
      ? props.space
      : found.opens;
  const ask = { space, ...(screen === undefined ? {} : { screen }) };
  const home = useKinEnginePage(target, ask);
  // With no record open this is the page's own read again, so nothing more is asked.
  const opened = useKinEnginePage(target, record === null ? ask : { space, record });
  const { names } = useKinWorkDirectory(target, true);
  const { may, act } = useKinEngineAct(target);
  const [saves, setSaves] = useState(0);
  const place =
    found === undefined
      ? undefined
      : {
          name: found.name,
          tabs: kinPlaceTabs(found, { space, screen }, bySpace),
          onTab: props.onTab,
        };
  const host: EngineHost = {
    target,
    me: names.me ?? "",
    people: [...names.people].map(([id, name]) => ({ id, name })),
    zone: names.zone ?? undefined,
    now: useNowMinuteMs(),
    currency: useKinHomeCurrency(target),
    country: useKinCompanyCountry(target),
    online: kinHostLink(useKinHostAt(environmentId)) === "connected",
    may,
    ListRead: LiveListRead,
    act: async (commands, uploads) => {
      const answer = await act(commands, uploads);
      if (answer._tag === "done") setSaves((count) => count + 1);
      return answer;
    },
    saved: () => setSaves((count) => count + 1),
    saves,
    Manage: EngineManageMenu,
    open: (row, how) => onOpen(row?.id ?? null, how),
    leave: props.onLeave,
    under: props.under,
  };
  const stateOf = (read: ReturnType<typeof useKinEnginePage>): EnginePageState => {
    switch (read._tag) {
      case "ready":
        return { _tag: "ready", page: read.value, readAt: null };
      case "failed":
        return {
          _tag: "failed",
          cause: read.cause,
          retry: () => {
            retryKinAccess(environmentId);
            read.refresh();
          },
        };
      case "loading":
        return { _tag: "loading" };
      default:
        return { _tag: "gone" };
    }
  };
  if (home._tag === "gone" || home._tag === "refused")
    return <EngineGonePage host={host} space={space} main={props.opensIn === "main"} />;
  return (
    <EnginePage
      state={stateOf(home)}
      record={record === null ? null : stateOf(opened)}
      host={host}
      main={props.opensIn === "main"}
      place={place}
      notice={
        props.asks.length === 0 ? undefined : (
          <EngineAskPeople
            target={target}
            spaces={props.asks}
            online={host.online}
            onDone={props.onAsked}
          />
        )
      }
    />
  );
}
