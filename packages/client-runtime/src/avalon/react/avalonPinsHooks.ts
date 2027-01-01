import { useAtomValue } from "@effect/atom-react";
import type {
  AvalonChatId,
  AvalonChatPin,
  AvalonChatPinId,
  AvalonChatPinInput,
  AvalonChatPinsResult,
  AvalonChatUnpinInput,
} from "@t3tools/contracts/avalonChat";
import type { AvalonPeopleProfilesResult } from "@t3tools/contracts/avalonPeople";
import type { AvalonOwnerTimeZone } from "@t3tools/contracts/avalonTriggers";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useState } from "react";

import { squashAtomCommandFailure } from "../../state/runtime.ts";
import { selectAvalonInboxView } from "../avalonInboxModel.ts";
import {
  avalonNextDayStart,
  avalonPinFailureText,
  avalonPinnableChats,
  avalonPinView,
  type AvalonPinZones,
} from "../avalonPins.ts";
import type { AvalonDirectory } from "../avalonScreenState.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonWorkDueZone } from "../avalonWork.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

type ChatTarget = AvalonScreenTarget & { readonly chatId: AvalonChatId };
type Foreground = (update: () => void) => () => void;

const localNow = () => DateTime.toDateUtc(DateTime.nowUnsafe());

const noPins: ReadonlyArray<AvalonChatPin> = [];
const noRead = Atom.make<AsyncResult.AsyncResult<AvalonChatPinsResult, unknown>>(
  AsyncResult.initial(),
);
const noZone = Atom.make<AsyncResult.AsyncResult<AvalonOwnerTimeZone, unknown>>(
  AsyncResult.initial(),
);
const noProfiles = Atom.make<AsyncResult.AsyncResult<AvalonPeopleProfilesResult, unknown>>(
  AsyncResult.initial(),
);

function dueTime(pin: AvalonChatPin) {
  if (
    pin._tag === "hidden" ||
    pin._tag === "gone" ||
    pin.state === "done" ||
    pin.state === "dropped"
  )
    return null;
  return pin.dueAt === null ? null : { allDay: pin.dueAllDay };
}

export function makeAvalonPinsHooks<R, ER>({
  avalonClient,
  registry,
  useAtomCommand,
}: AvalonHookApp<R, ER>) {
  function useAvalonPinZones(
    { environmentId, orgId }: AvalonScreenTarget,
    personId: string | null,
    enabled = true,
  ): AvalonPinZones {
    const supported = useAtomValue(
      avalonClient.chatPinsSupported({ environmentId, input: { orgId } }),
    );
    const active = enabled && supported;
    const zoneResult = useAtomValue(
      active ? avalonClient.workZone({ environmentId, input: { orgId } }) : noZone,
    );
    const profilesResult = useAtomValue(
      active && personId !== null
        ? avalonClient.profiles({ environmentId, input: { orgId } })
        : noProfiles,
    );
    const zone = Option.getOrNull(AsyncResult.value(zoneResult))?.timeZone ?? null;
    const readerZone =
      personId === null
        ? null
        : (Option.getOrNull(AsyncResult.value(profilesResult))?.profiles.find(
            (profile) => profile.personId === personId,
          )?.timeZone ?? null);
    return { zone, readerZone };
  }

  function useAvalonPins(
    { environmentId, orgId, chatId }: ChatTarget,
    names: AvalonPinZones,
    options: { readonly enabled?: boolean; readonly subscribeForeground?: Foreground } = {},
  ) {
    const { enabled = true, subscribeForeground } = options;
    const supported = useAtomValue(
      avalonClient.chatPinsSupported({ environmentId, input: { orgId } }),
    );
    const read = useAtomValue(
      enabled && supported
        ? avalonClient.chatPins({ environmentId, input: { orgId, chatId } })
        : noRead,
    );
    const pins = Option.getOrUndefined(AsyncResult.value(read))?.pins ?? noPins;
    const dated = pins.some((pin) => dueTime(pin) !== null);
    const reader = pins.some((pin) => dueTime(pin)?.allDay === false);
    const companyZone = avalonWorkDueZone(true, names);
    const readerZone = avalonWorkDueZone(false, names);
    const [now, setNow] = useState(localNow);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs only with local midnight and app foreground
    useEffect(() => {
      if (!dated) return;
      // How late a pin is counts the company's days, also where its time is said in the reader's.
      const zones = [companyZone, ...(reader ? [readerZone] : [])];
      let cancelMidnight: (() => void) | undefined;
      const update = () => {
        cancelMidnight?.();
        const at = localNow();
        setNow(at);
        const next = avalonNextDayStart(at, zones);
        if (next !== null)
          cancelMidnight = scheduleAvalonBounded(
            { delayMs: Math.max(0, next.getTime() - at.getTime()), maxRuns: 1 },
            update,
          );
      };
      update();
      const stop = subscribeForeground?.(update);
      return () => {
        cancelMidnight?.();
        stop?.();
      };
    }, [dated, reader, companyZone, readerZone, subscribeForeground]);
    return { supported, pins, views: pins.map((pin) => avalonPinView(pin, now, names)) };
  }

  function useAvalonPinActions({ environmentId, orgId }: AvalonScreenTarget) {
    const supported = useAtomValue(
      avalonClient.chatPinsSupported({ environmentId, input: { orgId } }),
    );
    const canPin = useAtomValue(avalonClient.chatPin.permissionAtom(environmentId));
    const canUnpin = useAtomValue(avalonClient.chatUnpin.permissionAtom(environmentId));
    const pin = useAtomCommand(avalonClient.chatPin, { reportFailure: false });
    const unpin = useAtomCommand(avalonClient.chatUnpin, { reportFailure: false });
    return {
      supported,
      canPin: supported && canPin,
      canUnpin: supported && canUnpin,
      pin: async (input: Omit<AvalonChatPinInput, "orgId">) => {
        const outcome = await pin({ environmentId, input: { ...input, orgId } });
        if (AsyncResult.isSuccess(outcome))
          registry.refresh(
            avalonClient.chatPins({ environmentId, input: { orgId, chatId: input.chatId } }),
          );
        return outcome;
      },
      unpin: async (input: Omit<AvalonChatUnpinInput, "orgId">) => {
        const outcome = await unpin({ environmentId, input: { ...input, orgId } });
        if (AsyncResult.isSuccess(outcome))
          registry.refresh(
            avalonClient.chatPins({ environmentId, input: { orgId, chatId: input.chatId } }),
          );
        return outcome;
      },
    };
  }

  /** A record's page: the reader's chats, which of them it is pinned in, and one press either way. */
  function useAvalonRecordPins(
    target: AvalonScreenTarget,
    key: string,
    directory: AvalonDirectory,
  ) {
    const { environmentId, orgId } = target;
    const actions = useAvalonPinActions(target);
    const inboxAtom = avalonClient.inbox({ environmentId, input: {} });
    const inboxRead = useAtomValue(inboxAtom);
    const pinnedAtom = avalonClient.chatPinnedIn({ environmentId, input: { orgId, key } });
    const pinnedRead = useAtomValue(pinnedAtom);
    const [busy, setBusy] = useState<AvalonChatId | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const inbox = Option.getOrNull(AsyncResult.value(inboxRead))?.value ?? null;
    const pinned = Option.getOrNull(AsyncResult.value(pinnedRead))?.pins ?? null;
    const chats =
      inbox === null || pinned === null
        ? null
        : avalonPinnableChats({
            orgId,
            inbox: selectAvalonInboxView(inbox),
            directory,
          }).map((chat) => ({
            ...chat,
            pinId: pinned.find((pin) => pin.chatId === chat.chatId)?.pinId ?? null,
          }));
    const failed = AsyncResult.isFailure(pinnedRead)
      ? pinnedRead
      : AsyncResult.isFailure(inboxRead)
        ? inboxRead
        : null;
    const press = async (chat: {
      readonly chatId: AvalonChatId;
      readonly pinId: AvalonChatPinId | null;
    }) => {
      if (busy !== null) return;
      const { chatId, pinId } = chat;
      setBusy(chatId);
      setProblem(null);
      const outcome =
        pinId === null
          ? await actions.pin({ chatId, key })
          : await actions.unpin({ chatId, pinId });
      if (AsyncResult.isFailure(outcome))
        setProblem(
          avalonPinFailureText(squashAtomCommandFailure(outcome), pinId === null ? "pin" : "unpin"),
        );
      registry.refresh(pinnedAtom);
      setBusy(null);
    };
    return {
      chats,
      failed: chats === null ? failed : null,
      retry: () => {
        registry.refresh(inboxAtom);
        registry.refresh(pinnedAtom);
      },
      may: (pinId: AvalonChatPinId | null) => (pinId === null ? actions.canPin : actions.canUnpin),
      busy,
      problem,
      press,
    };
  }

  return { useAvalonPinZones, useAvalonPins, useAvalonPinActions, useAvalonRecordPins };
}
