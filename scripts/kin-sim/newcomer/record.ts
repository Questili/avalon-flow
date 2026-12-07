// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- records wall time and screenshots of a disposable browser.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import { frameChange, isControl, sameControlState } from "./frame-change.ts";
import {
  blankTruth,
  record,
  type Entry,
  type SessionPaths,
  type Target,
  type Truth,
} from "./journal.ts";
import {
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
  | "changed"
  | "swallowedClick"
  | "outsidePointerChangeShare"
  | "pixelChangeShare"
  | "firstChangeMs"
  | "settledMs"
  | "screenWaitMs"
  | "settleCapped"
>;

const realClock = {
  now: () => performance.now(),
  pause: (ms: number) => NodeTimersPromises.setTimeout(ms),
};

async function observe(
  driver: Surface,
  before: Frame,
  dispatch: () => Promise<void>,
  deliberateWait: boolean,
  clock: typeof realClock,
  point: Point | null,
  target: Target | null,
  command: Input["command"],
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
  const until = started + 10_000;
  let observed = false;
  while (clock.now() < until) {
    const timeout = Math.max(1, Math.ceil(until - clock.now()));
    const next = await driver.look(timeout).catch(() => null);
    if (next) {
      observed = true;
      const now = clock.now();
      if (
        firstChangeMs === null &&
        (before.address !== next.address ||
          (command === "hover"
            ? (await frameChange(before.png, next.png, point)).outside > 0.005
            : !before.png.equals(next.png)))
      )
        firstChangeMs = Math.round(now - started);
      if (equalSince === null || !frame.png.equals(next.png)) equalSince = now;
      frame = next;
      if ((doneAt !== null || deliberateWait) && now - equalSince >= 300) {
        settledMs = Math.min(10_000, Math.round(now - started));
        break;
      }
    }
    await clock.pause(Math.max(0, Math.min(100, until - clock.now())));
  }
  await action;
  // A deliberate wait can outlast the settling window; always show the actual post-wait screen.
  if (deliberateWait || settledMs === null) {
    const final = await driver.look(1_000).catch(() => null);
    if (final) {
      observed = true;
      frame = final;
    }
  }
  const change = observed ? await frameChange(before.png, frame.png, point) : null;
  const clicking = command === "click" || command === "double-click" || command === "right-click";
  const afterTarget =
    observed && clicking && target && point
      ? await driver.targetAt(point).catch(() => undefined)
      : undefined;
  const stateChanged =
    target !== null && afterTarget !== undefined && !sameControlState(target, afterTarget);
  const routeChanged = before.address !== frame.address;
  const swallowedClick =
    !actionError &&
    target !== null &&
    isControl(target) &&
    afterTarget !== undefined &&
    !stateChanged &&
    !routeChanged &&
    change !== null &&
    change.outside <= 0.005;
  const observation: Observation = {
    changed:
      change === null
        ? null
        : !swallowedClick &&
          (stateChanged ||
            routeChanged ||
            firstChangeMs !== null ||
            (command === "hover" ? change.outside > 0.005 : change.all > 0)),
    swallowedClick,
    pixelChangeShare: change?.all ?? null,
    outsidePointerChangeShare: change?.outside ?? null,
    firstChangeMs,
    settledMs,
    screenWaitMs: Math.max(settledMs ?? 10_000, deliberateWait ? Math.round(doneAt! - started) : 0),
    settleCapped: settledMs === null,
  };
  return {
    frame: observed ? frame : undefined,
    observation,
    actionError: actionError ?? (observed ? null : "Screen unavailable after action"),
  };
}

export function recorder(paths: SessionPaths, driver: Surface, clock = realClock, hidePath = true) {
  let seq = 0;
  let previous: { photo: Frame; look: Look } | undefined;
  let pointer: Point | null = null;
  const privatePicture = (picture: string) =>
    NodePath.join(paths.truthDir, `${NodePath.basename(paths.dir)}-${NodePath.basename(picture)}`);
  const photo = async (name: string, shot: Frame): Promise<Look> => {
    if (
      previous?.photo.png.equals(shot.png) &&
      previous.look.address === shot.address &&
      previous.look.title === shot.title
    )
      return previous.look;
    const picture = NodePath.join(paths.dir, `${String(seq).padStart(5, "0")}-${name}.png`);
    await NodeFSP.writeFile(privatePicture(picture), shot.png, { flag: "wx", mode: 0o600 });
    await NodeFSP.writeFile(picture, shot.png, { flag: "wx", mode: 0o600 });
    return { picture, ...driver.view, address: shot.address, title: shot.title };
  };
  return async (
    input:
      | Input
      | { readonly command: "start" | "stop"; readonly args: Args; readonly expect?: undefined },
  ) => {
    const time = new Date().toISOString();
    seq++;
    const point = commandPoint(input);
    if (point) pointer = point;
    const acting = isAction(input.command);
    const baseline = acting ? await driver.look(3_000).catch(() => undefined) : undefined;
    const before = baseline ? await photo("before", baseline) : (previous?.look ?? null);
    const at = pointer;
    const target =
      at && input.command !== "stop" ? await driver.targetAt(at).catch(() => null) : null;
    let actionError: string | null = null;
    let observation: Observation = blankTruth;
    let afterPhoto: Frame | undefined;
    const action = input.command;
    if (isAction(action)) {
      if (baseline) {
        const result = await observe(
          driver,
          baseline,
          () => driver.act({ command: action, args: input.args }, point),
          action === "wait",
          clock,
          point,
          target,
          action,
        );
        ({ frame: afterPhoto, observation, actionError } = result);
      } else {
        actionError = "Screen unavailable before action; no input dispatched";
      }
    } else if (input.command !== "stop") {
      afterPhoto = await driver.look(3_000).catch(() => undefined);
      if (!afterPhoto) actionError = "Screen unavailable";
    }
    const after = afterPhoto ? await photo("after", afterPhoto) : (previous?.look ?? null);
    const entry: Entry = {
      seq,
      time,
      command: input.command,
      args: input.args,
      expect: input.expect ?? null,
      before,
      after,
    };
    const truthLook = (look: Look | null) =>
      look && { ...look, picture: privatePicture(look.picture) };
    const workerLook = (look: Look | null) =>
      look && {
        ...look,
        address: hidePath ? URL.parse(look.address)?.host || "(app)" : look.address,
      };
    const worker = { ...entry, before: workerLook(before), after: workerLook(after) };
    await record(paths, worker, {
      before: truthLook(before),
      after: truthLook(after),
      ...observation,
      pointer,
      target,
      actionError,
      ...(await driver.diagnostics()),
    });
    if (afterPhoto && after) previous = { photo: afterPhoto, look: after };
    return { after: worker.after, actionError: actionError !== null };
  };
}
