// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- isolated simulator process clock.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

export const clockFile = (meta: string) => NodePath.join(meta, "scenario-clock");

export const wallMillis = () => Math.trunc(performance.timeOrigin + performance.now());

export async function writeEpoch(meta: string, epoch: number, origin = wallMillis()) {
  if (!Number.isSafeInteger(epoch) || !Number.isFinite(new Date(epoch).getTime()))
    throw new Error("Invalid simulator clock epoch");
  const file = clockFile(meta);
  const next = `${file}.next`;
  await NodeFSP.writeFile(
    next,
    `${epoch}
${origin}`,
    { mode: 0o600 },
  );
  await NodeFSP.rename(next, file);
}

export function readEpoch(file: string) {
  const text = NodeFS.readFileSync(file, "utf8");
  const [epoch, origin] = text.split("\n").map(Number);
  if (
    !/^-?\d+\n\d+$/.test(text) ||
    !(Math.abs(epoch!) <= 8_640_000_000_000_000) ||
    !Number.isSafeInteger(origin)
  )
    throw new Error("Invalid simulator clock file");
  return { epoch: epoch!, origin: origin! };
}

export function scopedDate(file: string, NativeDate = Date, realNow = wallMillis): DateConstructor {
  const now = () => {
    const { epoch, origin } = readEpoch(file);
    return epoch + Math.max(0, realNow() - origin);
  };
  return new Proxy(NativeDate, {
    construct: (target, args, newTarget) =>
      Reflect.construct(target, args.length === 0 ? [now()] : args, newTarget),
    apply: () => new NativeDate(now()).toString(),
    get: (target, key, receiver) => (key === "now" ? now : Reflect.get(target, key, receiver)),
  });
}
