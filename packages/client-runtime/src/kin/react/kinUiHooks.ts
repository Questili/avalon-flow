import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  KinUiSubscribeInput,
  KinUiSnapshot,
  KinUiNode,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import {
  kinUiAction,
  kinUiEdit,
  kinUiInitial,
  kinUiProject,
  kinUiReduce,
  kinUiReply,
  kinUiSelected,
  kinUiReviewMachine,
  type KinUiInteraction,
  type KinUiReview,
} from "../kinUiRuntime.ts";
import { runKinCommand } from "../kinRunCommand.ts";
import type { KinHookApp } from "./kinHookApp.ts";

export function useKinUiBlock<R, E>(
  app: KinHookApp<R, E>,
  environmentId: EnvironmentId,
  input: KinUiSubscribeInput,
) {
  const { kinClient, registry } = app;
  const source = kinClient.uiSubscribe({ environmentId, input });
  const snapshot = useAtomValue(source);
  const canEdit = useAtomValue(kinClient.uiPropose.permissionAtom(environmentId));
  const [status, setStatus] = useState({
    source,
    epoch: snapshot,
    review: { phase: "idle" } as KinUiReview,
  });
  function start(epoch: KinUiSnapshot | null | undefined) {
    const current = () => registry.get(source) === epoch;
    return {
      epoch,
      source,
      current,
      local: epoch?._tag === "ready" ? kinUiInitial(epoch) : null,
      machine: kinUiReviewMachine(current, (review) =>
        setStatus((prev) =>
          prev.source === source && prev.epoch === epoch ? { ...prev, review } : prev,
        ),
      ),
    };
  }
  const [view, setView] = useState(() => start(snapshot));
  if (view.epoch !== snapshot || view.source !== source) {
    setView(start(snapshot));
    setStatus({ source, epoch: snapshot, review: { phase: "idle" } });
    return null;
  }
  if (snapshot === undefined) return undefined;
  const { local, machine, current } = view;
  if (snapshot?._tag !== "ready" || !local) return null;
  const projection = kinUiProject(snapshot, local);
  if (!projection) return null;
  const change = (event: KinUiInteraction) => {
    setView((prev) =>
      prev.local && prev.epoch === snapshot
        ? { ...prev, local: kinUiReduce(snapshot, prev.local, event) }
        : prev,
    );
  };
  const canAct = (node: KinUiNode, hasReply: boolean) => {
    const action = kinUiAction(node);
    return action?.kind === "reply"
      ? hasReply
      : !!action && canEdit && kinUiSelected(action, local, projection) !== null;
  };
  const act = (node: KinUiNode, draft?: (text: string) => void) => {
    if (!current()) return;
    const action = kinUiAction(node);
    if (!action) return;
    if (action.kind === "reply") {
      const text = kinUiReply(snapshot, local, action);
      if (text) draft?.(text);
      return;
    }
    if (!canEdit) return;
    void machine.propose(async () => {
      const request = kinUiEdit(input, node.id, action, local, projection, app.newId());
      if (!request) return null;
      const result = await runKinCommand(registry, kinClient.uiPropose, {
        environmentId,
        input: request,
      });
      return AsyncResult.isSuccess(result) ? result.value : null;
    });
  };
  const settle = (accept: boolean) =>
    machine.settle(accept, async ({ opId, payload, payloadHash }) => {
      if (!accept)
        return AsyncResult.isSuccess(
          await runKinCommand(registry, kinClient.uiCancel, {
            environmentId,
            input: { ...input, opId },
          }),
        );
      const result = await runKinCommand(registry, kinClient.uiConfirm, {
        environmentId,
        input: { ...input, opId, payload, expectedPayloadHash: payloadHash },
      });
      return (
        AsyncResult.isSuccess(result) &&
        (result.value._tag === "done" ||
          (result.value._tag === "settled" && result.value.status === "ok"))
      );
    });
  return {
    snapshot,
    local,
    projection,
    change,
    act,
    review: status.review,
    settle,
    canEdit,
    canAct,
  };
}
