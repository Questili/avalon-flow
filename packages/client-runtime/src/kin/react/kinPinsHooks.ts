import { useAtomValue } from "@effect/atom-react";
import type {
  KinChatId,
  KinChatPin,
  KinChatPinId,
  KinChatPinInput,
  KinChatPinsResult,
  KinChatUnpinInput,
  KinOwnerTimeZone,
  KinPeopleProfilesResult,
} from "@t3tools/contracts";
import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useState } from "react";

import { squashAtomCommandFailure } from "../../state/runtime.ts";
import { selectKinInboxView } from "../kinInboxModel.ts";
import {
  kinNextDayStart,
  kinPinFailureText,
  kinPinnableChats,
  kinPinView,
  type KinPinZones,
} from "../kinPins.ts";
import type { KinDirectory } from "../kinScreenState.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import { kinWorkDueZone } from "../kinWork.ts";
import type { KinHookApp } from "./kinHookApp.ts";

type ChatTarget = KinScreenTarget & { readonly chatId: KinChatId };
type Foreground = (update: () => void) => () => void;

const localNow = () => DateTime.toDateUtc(DateTime.nowUnsafe());

const noPins: ReadonlyArray<KinChatPin> = [];
const noRead = Atom.make<AsyncResult.AsyncResult<KinChatPinsResult, unknown>>(
  AsyncResult.initial(),
);
const noZone = Atom.make<AsyncResult.AsyncResult<KinOwnerTimeZone, unknown>>(AsyncResult.initial());
const noProfiles = Atom.make<AsyncResult.AsyncResult<KinPeopleProfilesResult, unknown>>(
  AsyncResult.initial(),
);

function dueTime(pin: KinChatPin) {
  if (
    pin._tag === "hidden" ||
    pin._tag === "gone" ||
    pin.state === "done" ||
    pin.state === "dropped"
  )
    return null;
  return pin.dueAt === null ? null : { allDay: pin.dueAllDay };
}

export function makeKinPinsHooks<R, ER>({
  kinClient,
  registry,
  useAtomCommand,
}: KinHookApp<R, ER>) {
  function useKinPinZones(
    { environmentId, orgId }: KinScreenTarget,
    personId: string | null,
    enabled = true,
  ): KinPinZones {
    const supported = useAtomValue(
      kinClient.chatPinsSupported({ environmentId, input: { orgId } }),
    );
    const active = enabled && supported;
    const zoneResult = useAtomValue(
      active ? kinClient.workZone({ environmentId, input: { orgId } }) : noZone,
    );
    const profilesResult = useAtomValue(
      active && personId !== null
        ? kinClient.profiles({ environmentId, input: { orgId } })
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

  function useKinPins(
    { environmentId, orgId, chatId }: ChatTarget,
    names: KinPinZones,
    options: { readonly enabled?: boolean; readonly subscribeForeground?: Foreground } = {},
  ) {
    const { enabled = true, subscribeForeground } = options;
    const supported = useAtomValue(
      kinClient.chatPinsSupported({ environmentId, input: { orgId } }),
    );
    const read = useAtomValue(
      enabled && supported
        ? kinClient.chatPins({ environmentId, input: { orgId, chatId } })
        : noRead,
    );
    const pins = Option.getOrUndefined(AsyncResult.value(read))?.pins ?? noPins;
    const company = pins.some((pin) => dueTime(pin)?.allDay === true);
    const reader = pins.some((pin) => dueTime(pin)?.allDay === false);
    const companyZone = kinWorkDueZone(true, names);
    const readerZone = kinWorkDueZone(false, names);
    const [now, setNow] = useState(localNow);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs only with local midnight and app foreground
    useEffect(() => {
      if (!company && !reader) return;
      const zones = [...(company ? [companyZone] : []), ...(reader ? [readerZone] : [])];
      let cancelMidnight: (() => void) | undefined;
      const update = () => {
        cancelMidnight?.();
        const at = localNow();
        setNow(at);
        const next = kinNextDayStart(at, zones);
        if (next !== null)
          cancelMidnight = scheduleKinBounded(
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
    }, [company, reader, companyZone, readerZone, subscribeForeground]);
    return { supported, pins, views: pins.map((pin) => kinPinView(pin, now, names)) };
  }

  function useKinPinActions({ environmentId, orgId }: KinScreenTarget) {
    const supported = useAtomValue(
      kinClient.chatPinsSupported({ environmentId, input: { orgId } }),
    );
    const canPin = useAtomValue(kinClient.chatPin.permissionAtom(environmentId));
    const canUnpin = useAtomValue(kinClient.chatUnpin.permissionAtom(environmentId));
    const pin = useAtomCommand(kinClient.chatPin, { reportFailure: false });
    const unpin = useAtomCommand(kinClient.chatUnpin, { reportFailure: false });
    return {
      supported,
      canPin: supported && canPin,
      canUnpin: supported && canUnpin,
      pin: async (input: Omit<KinChatPinInput, "orgId">) => {
        const outcome = await pin({ environmentId, input: { ...input, orgId } });
        if (AsyncResult.isSuccess(outcome))
          registry.refresh(
            kinClient.chatPins({ environmentId, input: { orgId, chatId: input.chatId } }),
          );
        return outcome;
      },
      unpin: async (input: Omit<KinChatUnpinInput, "orgId">) => {
        const outcome = await unpin({ environmentId, input: { ...input, orgId } });
        if (AsyncResult.isSuccess(outcome))
          registry.refresh(
            kinClient.chatPins({ environmentId, input: { orgId, chatId: input.chatId } }),
          );
        return outcome;
      },
    };
  }

  /** A record's page: the reader's chats, which of them it is pinned in, and one press either way. */
  function useKinRecordPins(target: KinScreenTarget, key: string, directory: KinDirectory) {
    const { environmentId, orgId } = target;
    const actions = useKinPinActions(target);
    const inboxAtom = kinClient.inbox({ environmentId, input: {} });
    const inboxRead = useAtomValue(inboxAtom);
    const pinnedAtom = kinClient.chatPinnedIn({ environmentId, input: { orgId, key } });
    const pinnedRead = useAtomValue(pinnedAtom);
    const [busy, setBusy] = useState<KinChatId | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const inbox = Option.getOrNull(AsyncResult.value(inboxRead))?.value ?? null;
    const pinned = Option.getOrNull(AsyncResult.value(pinnedRead))?.pins ?? null;
    const chats =
      inbox === null || pinned === null
        ? null
        : kinPinnableChats({
            orgId,
            inbox: selectKinInboxView(inbox),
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
      readonly chatId: KinChatId;
      readonly pinId: KinChatPinId | null;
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
          kinPinFailureText(squashAtomCommandFailure(outcome), pinId === null ? "pin" : "unpin"),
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
      may: (pinId: KinChatPinId | null) => (pinId === null ? actions.canPin : actions.canUnpin),
      busy,
      problem,
      press,
    };
  }

  return { useKinPinZones, useKinPins, useKinPinActions, useKinRecordPins };
}
