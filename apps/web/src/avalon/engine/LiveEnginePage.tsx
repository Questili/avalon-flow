import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { useAvalonLiveViewer } from "@t3tools/client-runtime/avalon/react/avalonHookApp";
import {
  avalonPlaceOf,
  avalonPlaceTabs,
  avalonSpacePlaces,
} from "@t3tools/client-runtime/avalon/engine/places";
import type { AvalonChatOpensIn } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";

import { retryAvalonAccess } from "../avalonClient";
import { avalonHookApp } from "../avalonHookApp";
import { useNowMinuteMs } from "../useAvalonClock";
import { useAvalonHostAt } from "../useAvalonHost";
import { useAvalonCompanyCountry, useAvalonHomeCurrency } from "../useAvalonCompany";
import { useAvalonOwnerLevel } from "../useAvalonOwnerLevel";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "../useAvalonWork";
import { EngineGonePage } from "./EngineGonePage";
import { EngineAskPeople } from "./EngineAskPeople";
import { EngineChange, useEngineChangeWaits, type EngineChangeProps } from "./EngineChange";
import { EngineMailNext } from "./EngineMailNext";
import { EngineNewerOffer } from "./EngineNewerReady";
import { useAvalonEngineNewer } from "./avalonEngineGovernHooks";
import { EngineManageMenu } from "./EngineManage";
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
  /** The version that just went live from here and can read mail; gone once that is undone. */
  readonly mail: number | null;
  readonly onMailDone: () => void;
  readonly onLive: EngineChangeProps["onLive"];
  /** The change that waits is open at this revision, 0 for whichever there is; null is put away. */
  readonly change: number | null;
  readonly onChange: (open: boolean) => void;
  /** The record the open one was opened from. */
  readonly under: string | undefined;
  readonly onTab: (tab: { readonly space: string; readonly screen?: string }) => void;
}

/** A Space as its host has it. Another person signing in here starts it afresh. */
export function LiveEnginePage(props: AvalonWorkTarget & Opening) {
  const { viewer } = useAvalonLiveViewer(avalonHookApp, props);
  return <ViewerPage key={JSON.stringify([viewer, props.space, props.screen])} {...props} />;
}

function ViewerPage(props: AvalonWorkTarget & Opening) {
  const { environmentId, orgId, screen, record, onOpen } = props;
  const target = { environmentId, orgId };
  const { spaces } = useAtomValue(avalonEngineShownAtom(target));
  const found = avalonPlaceOf(avalonSpacePlaces(spaces), props.space);
  // The holder's address, for someone who can open only a part of it, is that part.
  const space =
    found === undefined || found.spaces.some((one) => one.space === props.space)
      ? props.space
      : found.opens;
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
  const changeWaits = useEngineChangeWaits(target, space);
  const owner = useAvalonOwnerLevel(environmentId);
  const readsMail =
    owner && home._tag === "ready" && home.value.space.version === props.mail && record === null;
  const update = useAvalonEngineNewer(
    target,
    owner &&
      !changeWaits &&
      record === null &&
      !props.asks.length &&
      !readsMail &&
      home._tag === "ready"
      ? home.value
      : null,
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
    target,
    me: names.me ?? "",
    people: [...names.people].map(([id, name]) => ({ id, name })),
    zone: names.zone ?? undefined,
    now: useNowMinuteMs(),
    currency: useAvalonHomeCurrency(target),
    country: useAvalonCompanyCountry(target),
    online: avalonHostLink(useAvalonHostAt(environmentId)) === "connected",
    may,
    ListRead: LiveListRead,
    act: async (commands, uploads, undoes) => {
      const answer = await act(commands, uploads, undoes);
      if (answer._tag === "done") setSaves((count) => count + 1);
      return answer;
    },
    saved: () => setSaves((count) => count + 1),
    saves,
    Manage: EngineManageMenu,
    WhatIPaid: EngineWhatIPaid,
    open: (row, how) => onOpen(row?.id ?? null, how),
    leave: props.onLeave,
    under: props.under,
  };
  const stateOf = (read: ReturnType<typeof useAvalonEnginePage>): EnginePageState => {
    switch (read._tag) {
      case "ready":
        return { _tag: "ready", page: read.value, readAt: null };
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
        props.asks.length > 0 ? (
          <EngineAskPeople
            target={target}
            spaces={props.asks}
            online={host.online}
            onDone={props.onAsked}
          />
        ) : changeWaits && home._tag === "ready" ? (
          <EngineChange
            key={space}
            target={target}
            space={home.value.space}
            online={host.online}
            open={props.change}
            onOpen={props.onChange}
            me={names.me}
            onLive={props.onLive}
          />
        ) : readsMail ? (
          <EngineMailNext
            target={target}
            space={home.value.space}
            zone={host.zone}
            online={host.online}
            may={host.may}
            onDone={props.onMailDone}
          />
        ) : update.pending || (host.online && update.may && update.dismiss) ? (
          <EngineNewerOffer target={target} online={host.online} update={update} />
        ) : undefined
      }
    />
  );
}
