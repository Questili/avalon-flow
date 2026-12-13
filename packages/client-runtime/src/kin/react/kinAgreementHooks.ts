import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-i18n";
import {
  kinAgreementParts,
  type KinChatPromise,
  type KinChatPromisesInput,
  type KinMessage,
} from "@t3tools/contracts";
import type { KinWorkFilter } from "../kinWork.ts";
import { kinListSend } from "../kinLists.ts";

import type { KinDealRow, KinRecordDetail } from "@t3tools/contracts";
import { useState } from "react";
import { kinChatPromiseFilters, kinDealAgreements } from "../kinPromises.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import { kinWorkSettled, type KinWorkNames } from "../kinWork.ts";
import type { KinHookApp } from "./kinHookApp.ts";

interface Draft {
  readonly text: string;
  readonly id: string;
  readonly pending?: ReturnType<typeof kinDealAgreements>;
  readonly next?: number;
}

// Unsent words stay on this device across navigation, never in a shared deal or an RPC cache.
const drafts = new Map<string, Draft>();

export function makeKinAgreement<R, E>(app: KinHookApp<R, E>) {
  return function useKinAgreement(
    target: KinScreenTarget,
    deal: KinDealRow,
    names: KinWorkNames,
    now: Date,
  ) {
    const { environmentId, orgId } = target;
    const scope = JSON.stringify([environmentId, orgId, names.me, deal.key]);
    const create = app.useAtomCommand(app.kinClient.workCreate, { reportFailure: false });
    const update = app.useAtomCommand(app.kinClient.workUpdate, { reportFailure: false });
    const [draft, setDraft] = useState<Draft>(
      () => drafts.get(scope) ?? { text: "", id: app.newId() },
    );
    const [busy, setBusy] = useState(false);
    const [recorded, setRecorded] = useState<readonly KinRecordDetail[]>([]);
    const [problem, setProblem] = useState<string | null>(null);
    const [open, setOpen] = useState(draft.text !== "");
    const remember = (value: Draft) => {
      setDraft(value);
      if (value.text === "") drafts.delete(scope);
      else drafts.set(scope, value);
    };
    const parts = draft.pending ?? kinDealAgreements(draft.text, deal.party.title, now, names.zone);
    const save = async () => {
      if (busy || !parts.length || !names.me) return;
      setBusy(true);
      setProblem(null);
      try {
        for (let i = draft.next ?? 0; i < parts.length; i++) {
          // Keep the request and dates stable even if the reply is lost over midnight.
          remember({ ...draft, pending: parts, next: i });
          const result = kinWorkSettled(
            await create({
              environmentId,
              input: {
                ...parts[i]!,
                orgId,
                deal: deal.key,
                party: deal.party.key,
                category: "obligation",
                clientRequestId: `${draft.id}:${i}`,
              },
            }),
          );
          if (!result.ok) {
            setProblem(result.problem);
            return;
          }
          setRecorded((previous) => [
            ...previous.filter((one) => one.key !== result.item.key),
            result.item,
          ]);
        }
        remember({ text: "", id: app.newId() });
        setOpen(false);
      } finally {
        setBusy(false);
      }
    };
    const undo = async (item: KinRecordDetail) => {
      if (busy) return;
      setBusy(true);
      const result = kinWorkSettled(
        await update({
          environmentId,
          input: { orgId, key: item.key, rev: item.rev, state: "dropped", mistaken: true },
        }),
      );
      setBusy(false);
      setProblem(result.ok ? null : result.problem);
      if (result.ok) setRecorded((previous) => previous.filter((one) => one.key !== item.key));
    };
    return {
      open,
      setOpen,
      busy,
      problem,
      recorded,
      save,
      undo,
      text: draft.text,
      setText: (text: string) => {
        setProblem(null);
        remember({ text, id: app.newId() });
      },
      preview: parts
        .slice(draft.next ?? 0)
        .map(
          (one) =>
            `${one.side === "ours" ? "We" : deal.party.title}: ${one.title}${one.dueAt === undefined ? "" : " · " + one.dueAt}`,
        ),
      disabled: !parts.length || !names.me || busy,
    };
  };
}

export const kinChatAgreementCandidate = (message: KinMessage, viewer: string | null) =>
  message.author._tag === "human" &&
  message.author.personId === viewer &&
  message.status === "posted" &&
  message.kind === "text" &&
  message.widgetId === null &&
  !message.origin &&
  kinAgreementParts(message.body).length > 0;

export const kinChatAgreementResult = (filter: KinWorkFilter) =>
  filter.owner || filter.project || filter.party || filter.text.trim()
    ? null
    : filter.view === "open"
      ? "open"
      : filter.view === "closed"
        ? (filter.result ?? "both")
        : null;

export type KinChatAgreementProps = KinScreenTarget &
  Pick<KinChatPromisesInput, "messageId" | "result">;

export const KIN_CHAT_AGREEMENT = {
  recorded: msg("Recorded privately"),
  source: msg("From chat"),
  correct: msg("Correct"),
  undo: msg("Undo"),
  done: msg("Done"),
  dropped: msg("Dropped"),
  mistake: msg("Recorded by mistake"),
  open: msg("Open"),
  drop: msg("Drop"),
  save: msg("Save"),
  cancel: msg("Cancel"),
  reopen: msg("Reopen"),
  older: msg("Older promises"),
  latest: msg("Latest promises"),
  title: msg("Promise"),
};

export function makeKinChatAgreements<R, E>(
  app: Pick<KinHookApp<R, E>, "kinClient" | "registry" | "useAtomCommand" | "kinHostConnected">,
) {
  return function useKinChatAgreements(props: KinChatAgreementProps) {
    const { environmentId, orgId, messageId, result } = props;
    const [before, setBefore] = useState<number>();
    const query = (input: KinChatPromisesInput) =>
      app.kinClient.chatPromises({ environmentId, input });
    const atom = query({ orgId, result, messageId, before });
    const read = useAtomValue(atom);
    const data = AsyncResult.isSuccess(read) && !read.waiting ? read.value : null;
    const change = app.useAtomCommand(app.kinClient.changeChatPromise, { reportFailure: false });
    const allowed = useAtomValue(app.kinClient.changeChatPromise.permissionAtom(environmentId));
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const [edit, setEdit] = useState<{ key: string; text: string } | null>(null);
    const send = async (
      item: KinChatPromise,
      state: KinChatPromise["state"],
      title = item.title,
    ) => {
      if (busy || !allowed || !title.trim()) return;
      setBusy(true);
      const outcome = await kinListSend({
        online: () => app.kinHostConnected(environmentId),
        send: () =>
          change({
            environmentId,
            input: {
              orgId,
              messageId: item.messageId,
              index: item.index,
              rev: item.rev,
              state,
              title: title.trim(),
            },
          }),
      });
      setBusy(false);
      setProblem(outcome.ok ? null : outcome.problem);
      if (outcome.ok) setEdit(null);
      const refresh = new Set([atom, query({ orgId, messageId: item.messageId, result: "open" })]);
      for (const filter of kinChatPromiseFilters(item.state, state))
        refresh.add(query({ orgId, result: filter }));
      for (const page of refresh) app.registry.refresh(page);
    };
    const rows = (data?.promises ?? []).map((item) => {
      const key = `${item.messageId}:${item.index}`;
      const actions = !allowed
        ? []
        : item.state === "open"
          ? [
              { label: KIN_CHAT_AGREEMENT.correct, run: () => setEdit({ key, text: item.title }) },
              { label: KIN_CHAT_AGREEMENT.undo, run: () => void send(item, "mistake") },
              ...(!messageId
                ? [
                    { label: KIN_CHAT_AGREEMENT.done, run: () => void send(item, "done") },
                    { label: KIN_CHAT_AGREEMENT.drop, run: () => void send(item, "dropped") },
                  ]
                : []),
            ]
          : [{ label: KIN_CHAT_AGREEMENT.reopen, run: () => void send(item, "open") }];
      return {
        key,
        item,
        actions,
        editing:
          edit?.key === key
            ? {
                text: edit.text,
                type: (text: string) => setEdit({ key, text }),
                cancel: () => setEdit(null),
                save: () => void send(item, "open", edit.text),
              }
            : null,
      };
    });
    return {
      rows,
      busy,
      problem,
      older: data?.next === undefined ? null : () => setBefore(data.next),
      latest: before === undefined ? null : () => setBefore(undefined),
    };
  };
}
