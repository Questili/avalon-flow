import { useAtomValue } from "@effect/atom-react";
import type {
  KinRecordKey,
  KinSpaceChange,
  KinSpaceRowsInput,
  KinSpaceShapeInput,
  KinSpaceView,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";

import { kinListSend } from "../kinLists.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import { kinWorkReadState } from "../kinWorkForms.ts";
import type { KinHookApp } from "./kinHookApp.ts";

/** Spaces on one app's client: which there are, one kept current, and its two kinds of change. */
export function makeKinSpaceHooks<R, ER>(app: KinHookApp<R, ER>) {
  const { kinClient, useAtomCommand, kinHostConnected } = app;

  /** The spaces this viewer can open; empty until the host says, or when it refuses. */
  function useKinSpaces(target: KinScreenTarget) {
    const result = useAtomValue(
      kinClient.spacesList({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
    );
    return Option.getOrNull(AsyncResult.value(result))?.spaces ?? [];
  }

  /** One space, live: the definition this viewer is shown and the rows they may read. */
  function useKinSpace(
    target: KinScreenTarget,
    space: string,
    open?: { readonly page: string | null; readonly key: KinRecordKey | null },
  ) {
    return kinWorkReadState<KinSpaceView>(
      useAtomValue(
        kinClient.spaceLive({
          environmentId: target.environmentId,
          input: {
            orgId: target.orgId,
            space,
            ...(open?.page != null && open?.key != null
              ? { openPage: open.page, openKey: open.key }
              : {}),
          },
        }),
      ),
    );
  }

  /** A row changed, a page of rows read, or a copy of the definition; the open space shows it from the host's stream. */
  function useKinSpaceSend(target: KinScreenTarget, space: string) {
    const { environmentId, orgId } = target;
    const change = useAtomCommand(kinClient.spaceChange, { reportFailure: false });
    const shape = useAtomCommand(kinClient.spaceShape, { reportFailure: false });
    const rows = useAtomCommand(kinClient.spaceRows, { reportFailure: false });
    const online = () => kinHostConnected(environmentId);
    return {
      change: (one: KinSpaceChange) =>
        kinListSend({
          online,
          send: () => change({ environmentId, input: { orgId, space, change: one } }),
        }),
      shape: (one: Omit<KinSpaceShapeInput, "orgId" | "space">) =>
        kinListSend({
          online,
          send: () => shape({ environmentId, input: { orgId, space, ...one } }),
        }),
      rows: (one: Omit<KinSpaceRowsInput, "orgId" | "space">) =>
        kinListSend({
          online,
          send: () => rows({ environmentId, input: { orgId, space, ...one } }),
        }),
    };
  }

  return { useKinSpaces, useKinSpace, useKinSpaceSend };
}
