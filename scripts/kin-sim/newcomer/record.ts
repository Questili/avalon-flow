// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- records wall time and screenshots of a disposable browser.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { sleepBounded } from "../core/delay.ts";
import { closerPicture, glancePicture, workerPictures } from "./pictures.ts";
import { resolveTemperament, type Temperament } from "./temperament.ts";
import {
  changedOutsideBox,
  classifyActionOutcome,
  frameChange,
  isControl,
  sameControlState,
} from "./frame-change.ts";
import {
  blankTruth,
  record,
  type Entry,
  type Rect,
  type SessionPaths,
  type Target,
  type Truth,
} from "./journal.ts";
import {
  closerRegion,
  commandPoint,
  isAction,
  type Args,
  type Input,
  type Look,
  type Point,
} from "./protocol.ts";

import type { Frame, Surface } from "./surface.ts";

type Observation = Pick<
  Truth,
  | "outcome"
  | "changed"
  | "swallowedClick"
  | "outsidePointerChangeShare"
  | "pixelChangeShare"
  | "firstChangeMs"
  | "settledMs"
  | "screenWaitMs"
  | "settleCapped"
  | "sampleIntervalsMs"
>;

const pixels = (frame: Frame) => frame.comparisonPng ?? frame.png;

const realClock = {
  now: () => performance.now(),
  pause: (ms: number) => sleepBounded(ms),
};

async function observe(
  driver: Surface,
  before: Frame,
  dispatch: () => Promise<void>,
  deliberateWait: boolean,
  clock: typeof realClock,
  point: Point | null,
  target: Target | null,
  command: Entry["command"],
  announceWaits: number,
  focusBox: Rect | null,
) {
  let frame = before;
  let firstChangeMs: number | null = null;
  let settledMs: number | null = null;
  let equalSince: number | null = null;
  let doneAt: number | null = null;
  let actionError: string | null = null;
  const started = clock.now();
  const action = dispatch()
    .catch((error: unknown) => {
      actionError = String(error);
    })
    .finally(() => {
      doneAt = clock.now();
    });
  if (driver.sampleAfterDispatch) await action;
  const until = Math.max(
    started + Math.max(10_000, announceWaits),
    deliberateWait ? clock.now() + (driver.captureTimeout ?? 1_000) : 0,
  );
  const announceAt = started + announceWaits;
  const responseGraceMs =
    deliberateWait || command === "hover" ? 0 : (driver.responseGraceMs ?? 1_200);
  let waitAnnouncementMs: number | undefined;
  const clicking = ["click", "tap", "double-click", "right-click"].includes(command);
  const hasStructure = before.structure !== undefined;
  const samples: number[] = [];
  let lastSample: number | undefined;
  async function hasSubstantiveChange(next: Frame) {
    if (before.address !== next.address || before.title !== next.title) return true;
    if (hasStructure && next.structure !== undefined && before.structure !== next.structure)
      return true;
    if (clicking && target && point && isControl(target)) {
      const afterTarget = await driver.targetAt(point).catch(() => undefined);
      if (afterTarget !== undefined && !sameControlState(target, afterTarget)) return true;
      if (await changedOutsideBox(pixels(before), pixels(next), target.box)) return true;
      return !hasStructure && !pixels(before).equals(pixels(next));
    }
    if (point && command === "hover") {
      if (target) return changedOutsideBox(pixels(before), pixels(next), target.box);
      return !hasStructure && !pixels(before).equals(pixels(next));
    }
    return !pixels(before).equals(pixels(next));
  }
  let observed = false;
  while (clock.now() < until) {
    const deadline =
      announceWaits && firstChangeMs === null && !actionError ? Math.min(until, announceAt) : until;
    if (announceWaits && firstChangeMs === null && !actionError && clock.now() >= announceAt) {
      waitAnnouncementMs = announceWaits;
      break;
    }
    const timeout = Math.max(1, Math.ceil(deadline - clock.now()));
    const next = await driver
      .look(Math.min(timeout, driver.captureTimeout ?? timeout), { maskFocusBox: focusBox })
      .catch(() => null);
    if (next) {
      observed = true;
      const now = clock.now();
      if (lastSample !== undefined) samples.push(Math.round(now - lastSample));
      lastSample = now;
      if (firstChangeMs === null && (await hasSubstantiveChange(next)))
        firstChangeMs = Math.round(now - started);
      if (
        equalSince === null ||
        !pixels(frame).equals(pixels(next)) ||
        frame.structure !== next.structure
      )
        equalSince = now;
      frame = next;
      const quietEnough =
        firstChangeMs !== null ||
        actionError !== null ||
        deliberateWait ||
        now - started >= responseGraceMs;
      if (
        (doneAt !== null || deliberateWait) &&
        now - equalSince >= 300 &&
        quietEnough &&
        (!announceWaits || firstChangeMs !== null || actionError)
      ) {
        settledMs = Math.round(now - started);
        break;
      }
    }
    if (announceWaits && firstChangeMs === null && !actionError && clock.now() >= announceAt) {
      waitAnnouncementMs = announceWaits;
      break;
    }
    await clock.pause(
      Math.max(0, Math.min(100, (firstChangeMs === null ? deadline : until) - clock.now())),
    );
  }
  if (
    announceWaits &&
    firstChangeMs === null &&
    !actionError &&
    waitAnnouncementMs === undefined &&
    clock.now() >= announceAt
  )
    waitAnnouncementMs = announceWaits;
  await action;
  // Always capture a settled comparison frame with pointer parked away and focus decoration masked.
  const final = await driver
    .look(driver.captureTimeout ?? 1_000, {
      parkPointer: true,
      restorePointer: command === "hover" ? point : null,
      maskFocusBox: focusBox,
    })
    .catch(() => null);
  if (final) {
    observed = true;
    frame = final;
  }
  const change = observed ? await frameChange(pixels(before), pixels(frame), point) : null;
  const afterTarget =
    observed && clicking && target && point
      ? await driver.targetAt(point).catch(() => undefined)
      : undefined;
  const stateChanged =
    target !== null && afterTarget !== undefined && !sameControlState(target, afterTarget);
  const comparisonChanged = observed ? !pixels(before).equals(pixels(frame)) : false;
  const rawChanged = observed ? !before.png.equals(frame.png) : false;
  const outcome = observed
    ? classifyActionOutcome({
        beforeAddress: before.address,
        afterAddress: frame.address,
        beforeTitle: before.title,
        afterTitle: frame.title,
        beforeStructure: before.structure,
        afterStructure: frame.structure,
        stateChanged,
        comparisonChanged,
        rawChanged,
        transientChanged: firstChangeMs !== null,
      })
    : null;
  const swallowedClick =
    !actionError &&
    clicking &&
    target !== null &&
    isControl(target) &&
    afterTarget !== undefined &&
    outcome !== null &&
    outcome !== "responded";
  const observation: Observation = {
    outcome,
    changed: outcome === null ? null : outcome === "responded",
    swallowedClick,
    pixelChangeShare: change?.all ?? null,
    outsidePointerChangeShare: change?.outside ?? null,
    firstChangeMs:
      firstChangeMs ??
      (outcome === "responded" ? (settledMs ?? Math.round(clock.now() - started)) : null),
    settledMs,
    screenWaitMs: Math.max(
      settledMs ?? waitAnnouncementMs ?? Math.round(until - started),
      deliberateWait ? Math.round(doneAt! - started) : 0,
    ),
    settleCapped: settledMs === null && waitAnnouncementMs === undefined,
    ...(driver.sampleAfterDispatch ? { sampleIntervalsMs: samples } : {}),
  };
  return {
    frame: observed || waitAnnouncementMs !== undefined ? frame : undefined,
    observation,
    waitAnnouncementMs,
    actionError:
      actionError ??
      (observed || waitAnnouncementMs !== undefined ? null : "Screen unavailable after action"),
  };
}

type Context = Pick<Entry, "interruption" | "waitChoice" | "refused">;
type Notification = {
  readonly command: "open-notification";
  readonly link: string;
  readonly args: [];
};

export function recorder(
  paths: SessionPaths,
  driver: Surface,
  clock = realClock,
  hidePath = true,
  rules: Temperament = resolveTemperament({ temperament: "calm" }),
) {
  let seq = 0;
  let previous: { frame: Frame; truth: Look; worker: Look } | undefined;
  let pointer: Point | null = null;
  const visible = workerPictures(paths.dir, rules.recentScreens);
  const save = async (name: string, frame: Frame) => {
    if (
      previous?.frame.png.equals(frame.png) &&
      previous.truth.address === frame.address &&
      previous.truth.title === frame.title &&
      visible.has(previous.worker.picture)
    )
      return previous;
    const filename = `${String(seq).padStart(5, "0")}-${name}.png`;
    const picture = NodePath.join(paths.dir, filename);
    const privatePicture = NodePath.join(
      paths.truthDir,
      `${NodePath.basename(paths.dir)}-${filename}`,
    );
    const full = {
      ...driver.view,
      address: frame.address,
      title: frame.title,
      ...(driver.unit ? { unit: driver.unit } : {}),
    };
    await driver.auditPicture?.(frame.png);
    const { png, ...image } = rules.glance
      ? await glancePicture(frame.png, driver.view)
      : { png: frame.png };
    if (png !== frame.png) await driver.auditPicture?.(png);
    await NodeFSP.writeFile(privatePicture, frame.png, { flag: "wx", mode: 0o600 });
    await visible.write(picture, png);
    return {
      frame,
      truth: { ...full, picture: privatePicture },
      worker: {
        ...full,
        ...image,
        picture,
        address: hidePath ? URL.parse(frame.address)?.host || "(app)" : frame.address,
      },
    };
  };
  return async (
    input:
      | Input
      | Notification
      | { readonly command: "start" | "stop"; readonly args: Args; readonly expect?: undefined },
    context: Context = {},
  ) => {
    const time = new Date().toISOString();
    seq++;
    const command = input.command;
    const closer = command === "look-closer";
    const notification = command === "open-notification" ? input : undefined;
    if (notification && !driver.openNotification)
      throw new Error("Notifications require a phone session");
    const captureTimeout = driver.captureTimeout ?? 3_000;
    const point = commandPoint(input);
    if (point && !closer && !context.refused) pointer = point;
    const acting = (notification !== undefined || isAction(command)) && !closer && !context.refused;
    const clicking = ["click", "tap", "double-click", "right-click"].includes(command);
    const target = point && acting ? await driver.targetAt(point).catch(() => null) : null;
    const focusBox =
      clicking && target && target.role !== "textbox" ? (target.hitRect ?? target.box) : null;
    const baseline = acting
      ? await driver
          .look(captureTimeout, { parkPointer: true, maskFocusBox: focusBox })
          .catch(() => undefined)
      : undefined;
    const before = baseline ? await save("before", baseline) : previous;
    let actionError: string | null = null;
    let observation: Observation = blankTruth;
    let waitAnnouncementMs: number | undefined;
    let afterFrame: Frame | undefined;
    if (acting) {
      if (baseline) {
        const announce = command === "wait" || notification ? 0 : rules.announceWaits;
        const result = await observe(
          driver,
          baseline,
          () =>
            notification
              ? driver.openNotification!(notification.link, 10_000)
              : driver.act(
                  { command: command as Input["command"], args: input.args },
                  point,
                  driver.sampleAfterDispatch ? 10_000 : announce || 10_000,
                ),
          command === "wait",
          clock,
          point,
          target,
          command,
          announce,
          focusBox,
        );
        ({ frame: afterFrame, observation, actionError, waitAnnouncementMs } = result);
      } else {
        actionError = "Screen unavailable before action; no input dispatched";
      }
    } else if (!context.refused && command !== "stop") {
      afterFrame = await driver.look(captureTimeout).catch(() => undefined);
      if (!afterFrame) actionError = "Screen unavailable";
    }
    const after = afterFrame ? await save("after", afterFrame) : previous;
    let workerAfter: Look | null = after?.worker ?? null;
    const region = closerRegion(input);
    if (!context.refused && closer && afterFrame && after && region) {
      const cropped = await closerPicture(afterFrame.png, driver.view, region).catch(() => null);
      if (cropped) {
        const { png, ...image } = cropped;
        const picture = NodePath.join(paths.dir, `${String(seq).padStart(5, "0")}-closer.png`);
        await driver.auditPicture?.(png);
        await visible.write(picture, png);
        workerAfter = { ...after.worker, ...image, picture };
      } else actionError = "Could not crop the picture at those coordinates";
    }
    await visible.keep(workerAfter?.picture);
    const entry: Entry = {
      seq,
      time,
      command,
      args: input.args,
      expect: "expect" in input ? (input.expect ?? null) : null,
      ...(notification
        ? {
            interruption: "A notification opened another screen",
            interruptionSource: "notification" as const,
          }
        : {}),
      before: before?.worker ?? null,
      after: workerAfter,
      ...context,
      ...(command === "start" ? { temperament: rules } : {}),
      ...(waitAnnouncementMs === undefined ? {} : { waitAnnouncementMs }),
    };
    await record(paths, entry, {
      before: before?.truth ?? null,
      after: after?.truth ?? null,
      finishedAt: new Date().toISOString(),
      ...observation,
      pointer,
      target,
      ...(after && driver.auditPicture ? { hostNameAudit: "passed" as const } : {}),
      actionError,
      ...(await driver.diagnostics()),
    });
    if (afterFrame) previous = after;
    return { seq, after: workerAfter, actionError, waitAnnouncementMs };
  };
}
