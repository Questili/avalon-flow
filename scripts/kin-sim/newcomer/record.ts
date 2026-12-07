// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- records wall time and screenshots of a disposable browser.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import sharp from "sharp";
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

type Photo = { readonly png: Buffer; readonly address: string; readonly title: string };
type Diagnostics = Pick<Truth, "consoleErrors" | "failedRequests" | "ruleHits">;
type Observation = Pick<
  Truth,
  "changed" | "pixelChangeShare" | "firstChangeMs" | "settledMs" | "screenWaitMs" | "settleCapped"
>;

export interface Driver {
  readonly sample: (timeout: number) => Promise<Photo>;
  readonly act: (input: Input, point: Point | null) => Promise<void>;
  readonly targetAt: (point: Point) => Promise<Target | null>;
  readonly diagnostics: () => Promise<Diagnostics>;
  readonly view: { readonly width: number; readonly height: number };
}

async function changedShare(a: Buffer, b: Buffer) {
  if (a.equals(b)) return 0;
  const [first, second] = await Promise.all(
    [a, b].map((png) => sharp(png).ensureAlpha().raw().toBuffer()),
  );
  if (first!.length !== second!.length) return 1;
  let pixels = 0;
  for (let index = 0; index < first!.length; index += 4)
    if (first!.readUInt32LE(index) !== second!.readUInt32LE(index)) pixels++;
  return pixels / (first!.length / 4);
}

const realClock = {
  now: () => performance.now(),
  pause: (ms: number) => NodeTimersPromises.setTimeout(ms),
};

async function observe(
  driver: Driver,
  before: Photo,
  dispatch: () => Promise<void>,
  deliberateWait: boolean,
  clock: typeof realClock,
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
    const next = await driver.sample(timeout).catch(() => null);
    if (next) {
      observed = true;
      const now = clock.now();
      if (firstChangeMs === null && !before.png.equals(next.png))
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
    const final = await driver.sample(1_000).catch(() => null);
    if (final) {
      observed = true;
      frame = final;
    }
  }
  const pixelChangeShare = observed ? await changedShare(before.png, frame.png) : null;
  const observation: Observation = {
    changed: pixelChangeShare === null ? null : firstChangeMs !== null || pixelChangeShare > 0,
    pixelChangeShare,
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

export function recorder(paths: SessionPaths, driver: Driver, clock = realClock) {
  let seq = 0;
  let previous: { photo: Photo; look: Look } | undefined;
  let pointer: Point | null = null;
  const photo = async (name: string, shot: Photo): Promise<Look> => {
    if (
      previous?.photo.png.equals(shot.png) &&
      previous.look.address === shot.address &&
      previous.look.title === shot.title
    )
      return previous.look;
    const picture = NodePath.join(paths.dir, `${String(seq).padStart(5, "0")}-${name}.png`);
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
    const baseline = acting ? await driver.sample(3_000).catch(() => undefined) : undefined;
    const before = baseline ? await photo("before", baseline) : (previous?.look ?? null);
    const at = pointer;
    const target =
      at && input.command !== "stop" ? await driver.targetAt(at).catch(() => null) : null;
    let actionError: string | null = null;
    let observation: Observation = blankTruth;
    let afterPhoto: Photo | undefined;
    const action = input.command;
    if (isAction(action)) {
      if (baseline) {
        const result = await observe(
          driver,
          baseline,
          () => driver.act({ command: action, args: input.args }, point),
          action === "wait",
          clock,
        );
        ({ frame: afterPhoto, observation, actionError } = result);
      } else {
        actionError = "Screen unavailable before action; no input dispatched";
      }
    } else if (input.command !== "stop") {
      afterPhoto = await driver.sample(3_000).catch(() => undefined);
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
    await record(paths, entry, {
      ...observation,
      pointer,
      target,
      actionError,
      ...(await driver.diagnostics()),
    });
    if (afterPhoto && after) previous = { photo: afterPhoto, look: after };
    return { after, actionError: actionError !== null };
  };
}
