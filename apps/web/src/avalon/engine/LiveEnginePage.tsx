import { avalonUndoFailed } from "@t3tools/client-runtime/avalon/avalonUndo";
import {
  AVALON_ENGINE_CHANGE_COPY as COPY,
  avalonWentBackSays,
} from "@t3tools/client-runtime/avalon/engine/changeCopy";
import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import { useMessages } from "gt-react";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { useAvalonLiveViewer } from "@t3tools/client-runtime/avalon/react/avalonHookApp";
import {
  avalonPlaceOf,
  avalonPlaceTabs,
  avalonSpacePlaces,
  type AvalonSpacePlace,
} from "@t3tools/client-runtime/avalon/engine/places";
import { AVALON_PROMISES_SPACE } from "@t3tools/contracts/avalonEngine";
import type { AvalonChatOpensIn } from "@t3tools/contracts/avalonPeople";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";

import { retryAvalonAccess } from "../avalonClient";
import { toastAvalonUndo, useAvalonUndoSpace } from "../avalonUndoToast";
import { avalonHookApp } from "../avalonHookApp";
import { useNowMinuteMs } from "../useAvalonClock";
import { useAvalonHostAt } from "../useAvalonHost";
import {
  useAvalonClosedDays,
  useAvalonCompanyCountry,
  useAvalonHomeCurrency,
} from "../useAvalonCompany";
import { useAvalonOwnerLevel } from "../useAvalonOwnerLevel";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "../useAvalonWork";
import { EngineGonePage } from "./EngineGonePage";
import { EngineAskPeople } from "./EngineAskPeople";
import { EngineChange, type EngineChangeProps } from "./EngineChange";
import {
  useAvalonEngineRestore,
  useAvalonEngineNewer,
  useAvalonTaskAccessCalls,
} from "./avalonEngineGovernHooks";
import { EngineManageMenu } from "./EngineManage";
import { EngineSource } from "./EngineSource";
import { EngineWhatIPaid } from "./EngineWhatIPaid";
import {
  LiveListRead,
  useAvalonEngineAct,
  useAvalonEnginePage,
  type EngineHost,
  type EngineOpening,
} from "./engineHost";
import { avalonEngineShownAtom } from "./avalonEngineHooks";
import { EnginePage, type EnginePageState } from "./EnginePage";

interface Opening {
  readonly space: string;
  readonly screen: string | undefined;
  readonly record: string | null;
  readonly opensIn: AvalonChatOpensIn;
  readonly onOpen: (record: string | null, how?: EngineOpening) => void;
  readonly onLeave: (record: string) => void;
  /** What just went live from here with nobody but owners in it. */
  readonly asks: ReadonlyArray<string>;
  readonly onAsked: () => void;
  readonly onLive: EngineChangeProps["onLive"];
  /** The change that waits is open at this revision, 0 for whichever there is; null is put away. */
  readonly change: number | "offer" | null;
  readonly onChange: (open: boolean) => void;
  /** The record the open one was opened from. */
  readonly under: string | undefined;
  readonly onTab: (tab: { readonly space: string; readonly screen?: string }) => void;
}

/** A Space as its host has it. Another person signing in here starts it afresh. */
export function LiveEnginePage(props: AvalonWorkTarget & Opening) {
  const { viewer } = useAvalonLiveViewer(avalonHookApp, props);
  const { spaces } = useAtomValue(avalonEngineShownAtom(props));
  const found = avalonPlaceOf(avalonSpacePlaces(spaces), props.space);
  // The holder's address, for someone who can open only a part of it, is that part.
  const space =
    found === undefined || found.spaces.some((one) => one.space === props.space)
      ? props.space
      : found.opens;
  useAvalonUndoSpace(space);
  return (
    <ViewerPage
      key={JSON.stringify([props.environmentId, props.orgId, viewer, space, props.screen])}
      {...props}
      space={space}
      found={found}
      viewer={viewer}
    />
  );
}

function ViewerPage(
  props: AvalonWorkTarget &
    Opening & {
      readonly viewer: string | null;
      readonly found: AvalonSpacePlace | undefined;
    },
) {
  const { environmentId, orgId, screen, record, onOpen, space, found } = props;
  const target = { environmentId, orgId };
  const tabs = found === undefined ? [] : avalonPlaceTabs(found, { space, screen });
  const ask = {
    space,
    ...(screen === undefined ? {} : { screen }),
    // Under a row of tabs every list shows its first rows at once.
    ...(tabs.length === 0 ? {} : { oneTab: false }),
  };
  const home = useAvalonEnginePage(target, ask);
  // With no record open this is the page's own read again, so nothing more is asked.
  const opened = useAvalonEnginePage(target, record === null ? ask : { space, record });
  const { names } = useAvalonWorkDirectory(target, true);
  const { may, act } = useAvalonEngineAct(target);
  const [saves, setSaves] = useState(0);
  const owner = useAvalonOwnerLevel(environmentId);
  const m = useMessages();
  const online = avalonHostLink(useAvalonHostAt(environmentId)) === "connected";
  const restore = useAvalonEngineRestore(target);
  const update = useAvalonEngineNewer(
    target,
    {
      space,
      page:
        owner && record === null && !props.asks.length && home._tag === "ready" ? home.value : null,
    },
    online && props.change === null
      ? (one) =>
          toastAvalonUndo({
            place: { ...target, personId: names.me ?? undefined },
            space,
            title: m(COPY.automatic(one.name)),
            undone: m(COPY.asItWas(one.name)),
            timeout: AVALON_UNDO_MS,
            undo: async () => {
              const back = await restore(one.space, one.previous, one.version);
              if (!back.ok) return avalonUndoFailed(back);
              return back.value._tag === "live"
                ? { detail: avalonWentBackSays(m, back.value.says) }
                : undefined;
            },
          })
      : undefined,
  );
  const place =
    found === undefined
      ? undefined
      : {
          name: found.name,
          tabs,
          onTab: props.onTab,
        };
  const host: EngineHost = {
    visit: space,
    target,
    scope: props.viewer ?? undefined,
    me: names.me ?? "",
    people: [...names.people].map(([id, name]) => ({ id, name })),
    zone: names.zone ?? undefined,
    now: useNowMinuteMs(),
    currency: useAvalonHomeCurrency(target),
    country: useAvalonCompanyCountry(target),
    closed: useAvalonClosedDays(target),
    online,
    reviews: update.reviews,
    may,
    ListRead: LiveListRead,
    act: async (commands, uploads, undoes) => {
      const answer = await act(commands, uploads, undoes);
      if (answer._tag === "done") setSaves((count) => count + 1);
      return answer;
    },
    saved: () => setSaves((count) => count + 1),
    saves,
    letIn: useAvalonTaskAccessCalls(target, owner),
    // The list every company has stays as it is, so there is nothing to manage.
    ...(space === AVALON_PROMISES_SPACE ? {} : { Manage: EngineManageMenu }),
    Source: EngineSource,
    WhatIPaid: EngineWhatIPaid,
    open: (row, how) => onOpen(row?.id ?? null, how),
    leave: props.onLeave,
    under: props.under,
  };
  const stateOf = (read: ReturnType<typeof useAvalonEnginePage>): EnginePageState => {
    switch (read._tag) {
      case "ready":
        return { _tag: "ready", page: read.value, readAt: read.value.readAt };
      case "failed":
        return {
          _tag: "failed",
          cause: read.cause,
          retry: () => {
            retryAvalonAccess(environmentId);
            read.refresh();
          },
        };
      case "loading":
        return { _tag: "loading", id: record };
      default:
        return { _tag: "gone" };
    }
  };
  if (home._tag === "gone" || home._tag === "refused")
    return <EngineGonePage host={host} space={space} main={props.opensIn === "main"} />;
  return (
    <>
      <EnginePage
        state={stateOf(home)}
        prefetchRecord={home.prefetchRecord}
        record={record === null ? null : stateOf(opened)}
        host={host}
        main={props.opensIn === "main"}
        place={place}
        notice={
          props.asks.length > 0 ? (
            <EngineAskPeople
              target={target}
              spaces={props.asks}
              online={host.online}
              onDone={props.onAsked}
            />
          ) : undefined
        }
      />
      {owner && home._tag === "ready" && props.change !== null ? (
        <EngineChange
          key={space}
          target={target}
          space={home.value.space}
          online={online}
          open={props.change}
          me={names.me}
          onClose={() => props.onChange(false)}
          onLive={props.onLive}
        />
      ) : null}
    </>
  );
}
