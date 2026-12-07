import type { Temperament } from "./temperament.ts";
import type { Role } from "../types.ts";

export const roles = ["owner", "co-owner", "lead", "teammate"] as const satisfies readonly Role[];
export const pointerActions = [
  "click",
  "double-click",
  "right-click",
  "hover",
  "scroll",
  "tap",
  "long-press",
  "swipe",
] as const;
export const surfaces = ["web", "phone"] as const;
export type SurfaceName = (typeof surfaces)[number];
export const coordinateCount = (command: string) =>
  command === "swipe" ? 4 : command === "scroll" ? 3 : 2;
export const actions = [
  ...pointerActions,
  "type",
  "key",
  "back",
  "forward",
  "reload",
  "open-app",
  "home-and-return",
  "wait",
  "look-closer",
] as const;
export const notes = ["say", "give-up", "done"] as const;
export const themes = ["light", "dark"] as const;
export type Action = (typeof actions)[number];
export type Command = Action | (typeof notes)[number] | "look" | "note" | "resumed";
export type Args = readonly (string | number)[];
export type Point = { readonly x: number; readonly y: number };

interface StartCommon {
  readonly session: string;
  readonly temperament: Temperament;
  readonly hidePath: boolean;
  readonly instance: string;
  readonly as: Role;
  readonly width: number;
  readonly height: number;
  readonly theme: (typeof themes)[number];
}

export type Start = StartCommon &
  (
    | { readonly surface: "web" }
    | { readonly surface: "phone"; readonly platform: "ios" | "android"; readonly device: string }
  );

export interface Input {
  readonly command: Command;
  readonly args: Args;
  readonly expect?: string;
}

export interface Look {
  readonly picture: string;
  readonly width: number;
  readonly height: number;
  readonly address: string;
  readonly title: string;
  readonly unit?: "pt" | "dp";
  readonly imageWidth?: number;
  readonly imageHeight?: number;
  readonly origin?: Point;
}

export const isAction = (command: string): command is Action =>
  actions.some((action) => action === command);

export const requiresExpectation = (command: string) =>
  isAction(command) && command !== "look-closer";

export function commandPoint(input: {
  readonly command: string;
  readonly args: Args;
}): Point | null {
  return pointerActions.some((action) => action === input.command) ||
    input.command === "look-closer"
    ? { x: Number(input.args[0]), y: Number(input.args[1]) }
    : null;
}

export function closerRegion(input: {
  readonly command: string;
  readonly args: Args;
}):
  | Point
  | { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  | null {
  if (input.command !== "look-closer") return null;
  if (input.args.length === 4) {
    return {
      x: Number(input.args[0]),
      y: Number(input.args[1]),
      width: Number(input.args[2]),
      height: Number(input.args[3]),
    };
  }
  return { x: Number(input.args[0]), y: Number(input.args[1]) };
}

export function validate(input: Input) {
  const { command, args, expect } = input;
  if (!Array.isArray(args)) throw new Error("Invalid command arguments");
  if (requiresExpectation(command) && (typeof expect !== "string" || !expect.trim()))
    throw new Error(`${command} requires --expect "<what I think will happen>"`);
  if ((expect?.length ?? 0) > 8_000) throw new Error("--expect cannot exceed 8000 characters");
  let ok: boolean;
  switch (command) {
    case "click":
    case "tap":
    case "long-press":
    case "swipe":
    case "double-click":
    case "right-click":
    case "hover":
    case "scroll":
      ok =
        args.length === coordinateCount(command) &&
        args.every((value) => typeof value === "number" && Number.isFinite(value));
      break;
    case "look-closer":
      ok =
        (args.length === 2 || args.length === 4) &&
        args.every((value) => typeof value === "number" && Number.isFinite(value)) &&
        (args.length === 2 || (Number(args[2]) > 0 && Number(args[3]) > 0));
      break;
    case "wait":
      ok =
        args.length === 1 &&
        typeof args[0] === "number" &&
        Number.isInteger(args[0]) &&
        args[0] >= 0 &&
        args[0] <= 15_000;
      if (!ok) throw new Error("wait needs an integer from 0 to 15000 milliseconds");
      break;
    case "type":
    case "key":
    case "say":
    case "give-up":
    case "done":
      ok =
        args.length === 1 &&
        typeof args[0] === "string" &&
        args[0].trim().length > 0 &&
        args[0].length <= 32_000;
      // A person can type whitespace as well.
      if (command === "type")
        ok = args.length === 1 && typeof args[0] === "string" && args[0].length <= 32_000;
      break;
    case "note":
      ok =
        (args[0] === "list" && args.length === 1) ||
        (args[0] === "drop" &&
          args.length === 2 &&
          Number.isInteger(args[1]) &&
          Number(args[1]) > 0) ||
        (args[0] === "add" &&
          args.length === 2 &&
          typeof args[1] === "string" &&
          args[1].trim().length > 0 &&
          [...args[1]].length <= 160 &&
          !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(args[1]));
      break;
    case "resumed":
    case "reload":
    case "open-app":
    case "home-and-return":
    case "look":
    case "back":
    case "forward":
      ok = args.length === 0;
      break;
    default:
      throw new Error("Unknown hands command");
  }
  if (!ok) throw new Error(`Invalid arguments for ${command}`);
  return input;
}

const webOnly = new Set<Command>(["double-click", "right-click", "hover", "forward"]);
const phoneOnly = new Set<Command>(["tap", "long-press", "swipe", "home-and-return"]);

export function validateSurface(input: Input, surface: SurfaceName) {
  if ((surface === "phone" ? webOnly : phoneOnly).has(input.command))
    throw new Error(`${input.command} is not available on the ${surface} surface`);
  if (
    surface === "phone" &&
    input.command === "key" &&
    !/^(enter|return|delete|backspace)$/i.test(String(input.args[0]))
  )
    throw new Error("Phone keys: Enter, Return, Delete, Backspace");
}
