import { useAtomValue } from "@effect/atom-react";
import type {
  AvalonDocDetail,
  AvalonProjectPage,
  AvalonRecordDetail,
  AvalonRecordId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useRef, useState } from "react";

import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import {
  mergePinnedDocSinceLooked,
  mergePinnedProjectSinceLooked,
  pinEntryLookedAt,
  type AvalonPinnedDocLook,
  type AvalonPinnedEntryLook,
  type AvalonPinnedProjectLook,
} from "../avalonSinceLooked.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

export interface AvalonLookedInput {
  readonly recordId: AvalonRecordId;
  readonly upTo: string;
}

/** Shared visit-pinning and `avalon.work.looked` hooks for web and mobile record screens. */
export function makeAvalonSinceLookedHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const { avalonClient, useAtomCommand, avalonHostConnected } = app;
  // The newest look this app sent per record, so a revisit can tell the cache's older copy apart.
  const lookedThisRun = new Map<string, string>();
  const lookKey = ({ environmentId, orgId }: AvalonScreenTarget, recordId: AvalonRecordId) =>
    `${environmentId}:${orgId}:${recordId}`;

  /**
   * Advances this person's look mark when they actually see the latest version of a record:
   * only while `visible` is true (never on a background refresh) and at most once per newer `upTo`.
   */
  function useAvalonRecordLooked(
    target: AvalonScreenTarget,
    input: AvalonLookedInput | null,
    visible: boolean,
  ) {
    const { environmentId, orgId } = target;
    const allowed = useAtomValue(avalonClient.workLooked.permissionAtom(environmentId));
    const send = useAtomCommand(avalonClient.workLooked, { reportFailure: false });
    const sent = useRef<{ readonly key: string; readonly ms: number } | null>(null);
    const inFlight = useRef<{ readonly key: string; readonly ms: number } | null>(null);
    const recordId = input?.recordId ?? null;
    const upTo = input?.upTo ?? null;

    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- posts the explicit look mark to the host when the person actually views the record
    useEffect(() => {
      if (!visible || !allowed || recordId === null || upTo === null) return;
      if (!avalonHostConnected(environmentId)) return;
      const ms = Date.parse(upTo);
      if (Number.isNaN(ms)) return;
      const key = lookKey({ environmentId, orgId }, recordId);
      if (sent.current !== null && sent.current.key === key && ms <= sent.current.ms) return;
      if (inFlight.current !== null && inFlight.current.key === key && ms <= inFlight.current.ms)
        return;
      inFlight.current = { key, ms };
      void send({ environmentId, input: { orgId, recordId, upTo } }).then((outcome) => {
        if (inFlight.current?.key === key && inFlight.current.ms === ms) inFlight.current = null;
        if (AsyncResult.isSuccess(outcome)) {
          if (sent.current === null || sent.current.key !== key || ms > sent.current.ms) {
            sent.current = { key, ms };
          }
          const before = lookedThisRun.get(key);
          if (before === undefined || ms > Date.parse(before)) lookedThisRun.set(key, upTo);
        }
      });
    }, [visible, allowed, environmentId, orgId, recordId, upTo, send]);
  }

  /** Pins an entry's first-render `lookedAt` for the visit so live re-reads never drop the line. */
  function useAvalonPinnedEntryLook(
    item: Pick<AvalonRecordDetail, "recordId" | "lookedAt"> | null,
  ): string | null | undefined {
    const [held, setHeld] = useState<AvalonPinnedEntryLook | null>(null);
    if (item === null) return undefined;
    const next = pinEntryLookedAt(held, item.recordId, item.lookedAt);
    if (next !== held) setHeld(next);
    return next?.lookedAt;
  }

  /** Pins a doc's visit mark and merges any live versions that arrive while the doc stays open. */
  function useAvalonPinnedDocLook(
    target: AvalonScreenTarget,
    doc: Pick<AvalonDocDetail, "recordId" | "lookedAt" | "sinceLooked"> | null,
    active: boolean,
  ): AvalonPinnedDocLook | null {
    const [held, setHeld] = useState<AvalonPinnedDocLook | null>(null);
    if (!active || doc === null) return null;
    const next = mergePinnedDocSinceLooked(
      held,
      doc.recordId,
      doc.lookedAt,
      doc.sinceLooked,
      lookedThisRun.get(lookKey(target, doc.recordId)) ?? null,
    );
    if (next !== held) setHeld(next);
    return next;
  }

  /** Pins a project's visit mark and merges any live changes that arrive while the page stays open. */
  function useAvalonPinnedProjectLook(
    target: AvalonScreenTarget,
    page: Pick<AvalonProjectPage, "project" | "lookedAt" | "sinceLooked"> | null,
  ): AvalonPinnedProjectLook | null {
    const [held, setHeld] = useState<AvalonPinnedProjectLook | null>(null);
    if (page === null) return null;
    const next = mergePinnedProjectSinceLooked(
      held,
      page.project.recordId,
      page.lookedAt,
      page.sinceLooked,
      lookedThisRun.get(lookKey(target, page.project.recordId)) ?? null,
    );
    if (next !== held) setHeld(next);
    return next;
  }

  return {
    useAvalonRecordLooked,
    useAvalonPinnedEntryLook,
    useAvalonPinnedDocLook,
    useAvalonPinnedProjectLook,
  };
}
