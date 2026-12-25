import type { C } from "../lang.ts";
import { readable } from "../service/words.ts";
import { yaml } from "../yaml.ts";
import { isTree, treeOf } from "./body.ts";
import { listed, oneOf } from "./words.ts";

/** A change to a Space an ask names in `about`, so that an owner's yes to it is their ask for it. */
const BUILD_ASK = "build:";
const NAMED = /^build:([a-z][a-z0-9_]{0,59})\.(.+)$/i;
// Never roles or screens: who sees what is only ever an owner's own words, or the publish card's.
const PLACE =
  /^(?:kinds\.[a-z][a-z0-9_]*(?:\.(?:fields|values|rules|moves|stages)\.[a-z][a-z0-9_]*)?|figures\.[a-z][a-z0-9_]*)$/;

export type AskedBuild = { readonly space: string; readonly places: ReadonlyArray<string> };

/** The change these name, undefined when none does, or what is wrong with how they name it. */
export const askedBuildIn = (
  about: ReadonlyArray<string>,
): AskedBuild | { readonly wrong: string } | undefined => {
  const said = about.filter((one) => one.toLowerCase().startsWith(BUILD_ASK));
  if (said.length === 0) return undefined;
  const parts = said.map((one) => NAMED.exec(one.trim()));
  const spaces = new Set(parts.map((one) => one?.[1]?.toLowerCase()));
  const places = [...new Set(parts.map((one) => one?.[2]?.toLowerCase() ?? ""))];
  const [space] = spaces;
  if (space === undefined || !places.every((one) => PLACE.test(one)))
    return {
      wrong:
        "Name each new part by its place, such as build:jobs.kinds.jobs.fields.due, or build:jobs.kinds.visits for a new list.",
    };
  if (spaces.size > 1) return { wrong: "Ask about one Space at a time." };
  return { space, places };
};

/** What the owner reads that their yes covers. */
export const askedBuildWords = (c: C, places: ReadonlyArray<string>) =>
  listed(
    places.map((place) => {
      const [top, name = "", , part] = place.split(".");
      if (top === "figures") return `the figure ${readable(name).toLowerCase()}`;
      const kind = c.kinds[name];
      if (part === undefined) return `a new list, ${readable(name).toLowerCase()}`;
      return `${readable(part).toLowerCase()} on ${kind === undefined ? readable(name).toLowerCase() : oneOf(c.def, name)}`;
    }),
  );

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The first place where a draft says more than the change asked for, or undefined. Besides the named
 * parts themselves, their names may join a list that is there, such as what a role or a screen shows,
 * and the examples may say anything: they try the draft and are no part of what goes live. A Space
 * that is new is all theirs but for the lists it keeps.
 */
export const beyondAsked = (
  before: string | undefined,
  after: string,
  { places }: AskedBuild,
): string | undefined => {
  const names = new Set(places.map((place) => place.split(".").at(-1)!));
  const under = (path: string) =>
    places.some((place) => path === place || path.startsWith(`${place}.`));
  const isNew = before === undefined;
  const walk = (was: unknown, now: unknown, path: string): string | undefined => {
    if (under(path) || path === "examples" || same(was, now)) return undefined;
    if (isNew && path !== "" && path !== "kinds" && !path.startsWith("kinds.")) return undefined;
    // A new link names the Space it goes to.
    if (path.startsWith("uses.") && was === undefined && same(now, {})) return undefined;
    // Saying that a role isn't shown the new part gives nobody anything.
    if (/^roles\..+\.hides$/.test(path) && Array.isArray(now))
      return now.every((one) => names.has(one) || (Array.isArray(was) && was.includes(one)))
        ? undefined
        : path;
    // What a role may do is never widened here, only what it is shown of the new part.
    const joins = !path.startsWith("roles.") || path.endsWith(".show");
    if (joins && Array.isArray(was) && Array.isArray(now)) {
      const left = now.filter((one) => !(typeof one === "string" && names.has(one)));
      return same(
        left,
        was.filter((one) => !(typeof one === "string" && names.has(one))),
      )
        ? undefined
        : path;
    }
    if (!isTree(now) || (was !== undefined && !isTree(was))) return path;
    const had = treeOf(was);
    // A part the change needs may sit in one that wasn't there: `kinds.jobs.moves` for a first move.
    const opens =
      was !== undefined || path === "uses" || places.some((place) => place.startsWith(`${path}.`));
    if (!opens && path !== "") return path;
    for (const key of new Set([...Object.keys(had), ...Object.keys(now)])) {
      const found = walk(had[key], now[key], path === "" ? key : `${path}.${key}`);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  try {
    return walk(isNew ? {} : yaml(before), yaml(after), "");
  } catch {
    return "the text";
  }
};
