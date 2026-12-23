import type { KinEngineAdjustNumber } from "@t3tools/contracts";

import { formulaOf, type CKind, type KindDef, type OnlyIf } from "../lang.ts";
import { labelOf } from "../service/words.ts";

export type NumberToken = {
  readonly index: number;
  readonly start: number;
  readonly end: number;
  readonly raw: string;
  readonly value: number;
  readonly prev: string;
  readonly next: string;
};

const isIdentStart = (ch: string) => /[a-zA-Z_]/.test(ch);
const isIdentPart = (ch: string) => /[a-zA-Z0-9_]/.test(ch);
const isDigit = (ch: string) => ch >= "0" && ch <= "9";

/** Finds every numeric literal in a formula without touching string literals or identifiers. */
export function scanNumbers(formula: string): ReadonlyArray<NumberToken> {
  const tokens: Array<{
    readonly kind: string;
    readonly text: string;
    readonly start: number;
    readonly end: number;
  }> = [];
  let at = 0;
  while (at < formula.length) {
    const ch = formula[at]!;
    if (/\s/.test(ch)) {
      at += 1;
      continue;
    }
    if (ch === "'") {
      const start = at;
      at += 1;
      while (at < formula.length) {
        if (formula[at] === "'" && formula[at + 1] === "'") {
          at += 2;
          continue;
        }
        if (formula[at] === "'") {
          at += 1;
          break;
        }
        at += 1;
      }
      tokens.push({ kind: "str", text: formula.slice(start, at), start, end: at });
      continue;
    }
    if (isIdentStart(ch)) {
      const start = at;
      at += 1;
      while (at < formula.length && isIdentPart(formula[at]!)) at += 1;
      tokens.push({ kind: "ident", text: formula.slice(start, at), start, end: at });
      continue;
    }
    if (isDigit(ch)) {
      const start = at;
      while (at < formula.length && isDigit(formula[at]!)) at += 1;
      if (formula[at] === "." && at + 1 < formula.length && isDigit(formula[at + 1]!)) {
        at += 1;
        while (at < formula.length && isDigit(formula[at]!)) at += 1;
      }
      tokens.push({ kind: "num", text: formula.slice(start, at), start, end: at });
      continue;
    }
    const two = formula.slice(at, at + 2);
    if (two === "<=" || two === ">=" || two === "!=") {
      tokens.push({ kind: "op", text: two, start: at, end: at + 2 });
      at += 2;
      continue;
    }
    tokens.push({ kind: "op", text: ch, start: at, end: at + 1 });
    at += 1;
  }

  const out: Array<NumberToken> = [];
  let index = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok.kind !== "num") continue;
    const prev = tokens[i - 1]?.text ?? "";
    const next = tokens[i + 1]?.text ?? "";
    out.push({
      index,
      start: tok.start,
      end: tok.end,
      raw: tok.text,
      value: Number(tok.text),
      prev,
      next,
    });
    index += 1;
  }
  return out;
}

const inferUnit = (formula: string, token: NumberToken, cKind: CKind): string | undefined => {
  const before = formula.slice(0, token.start).trimEnd();
  if (
    /(?:today|now)\s*[+-]$/.test(before) ||
    /\bdays\s*\([^)]*\)\s*(?:<=|>=|<|>|=|!=)$/.test(before)
  )
    return "days";
  const match = before.match(/([a-z][a-z0-9_]*)\s*(?:<=|>=|<|>|=|!=)$/);
  const ref = match?.[1];
  if (ref !== undefined) {
    const field = cKind.fields[ref];
    if (field?.ty.t === "num" && field.ty.unit) return field.ty.unit;
    const val = cKind.values[ref];
    if (val?.node.ty.t === "num" && val.node.ty.unit) return val.node.ty.unit;
  }
  const fallback = before.match(/blank\(\s*([a-z][a-z0-9_]*)\s*\)\s*,\s*$/);
  if (fallback?.[1]) {
    const field = cKind.fields[fallback[1]];
    if (field?.ty.t === "num" && field.ty.unit) return field.ty.unit;
  }
  return undefined;
};

const isRuleThreshold = (token: NumberToken): boolean => {
  if (
    token.value === 0 &&
    (token.prev === "=" || token.prev === "!=" || token.next === "=" || token.next === "!=")
  )
    return false;
  if (
    token.value === 100 &&
    (token.prev === "*" || token.prev === "/" || token.next === "*" || token.next === "/")
  )
    return false;
  return true;
};

const isValueThreshold = (formula: string, token: NumberToken): boolean => {
  if (token.value === 0) return false;
  if (
    token.value === 100 &&
    (token.prev === "*" || token.prev === "/" || token.next === "*" || token.next === "/")
  )
    return false;
  const before = formula.slice(0, token.start).trimEnd();
  if (/(?:today|now)\s*[+-]$/.test(before)) return true;
  if (["<", "<=", ">", ">="].includes(token.prev) || ["<", "<=", ">", ">="].includes(token.next))
    return true;
  if (/blank\(\s*[a-z][a-z0-9_]*\s*\)\s*,\s*$/.test(before)) return true;
  return false;
};

const isSingleOnlyIf = (value: OnlyIf | Record<string, OnlyIf>): value is OnlyIf =>
  typeof value.is === "string";

/** Extracts editable threshold numbers from a kind's rules, only_if checks, and threshold values. */
export function numbersOfKind(def: KindDef, cKind: CKind): ReadonlyArray<KinEngineAdjustNumber> {
  const out: Array<KinEngineAdjustNumber> = [];
  for (const [name, rule] of Object.entries(def.rules ?? {})) {
    for (const token of scanNumbers(rule.is)) {
      if (!isRuleThreshold(token)) continue;
      const unit = inferUnit(rule.is, token, cKind);
      out.push({
        id: `rule:${name}:${token.index}`,
        where: "rule",
        name,
        label: rule.say,
        say: rule.say,
        value: token.value,
        ...(unit === undefined ? {} : { unit }),
        formula: rule.is,
      });
    }
  }
  if (def.only_if !== undefined) {
    const entries: ReadonlyArray<readonly [string, OnlyIf]> = isSingleOnlyIf(def.only_if)
      ? [["add", def.only_if]]
      : Object.entries(def.only_if);
    for (const [name, rule] of entries) {
      for (const token of scanNumbers(rule.is)) {
        if (!isRuleThreshold(token)) continue;
        const unit = inferUnit(rule.is, token, cKind);
        out.push({
          id: `only_if:${name}:${token.index}`,
          where: "only_if",
          name,
          label: rule.say,
          say: rule.say,
          value: token.value,
          ...(unit === undefined ? {} : { unit }),
          formula: rule.is,
        });
      }
    }
  }
  for (const [name, worked] of Object.entries(def.values ?? {})) {
    const formula = formulaOf(worked);
    for (const token of scanNumbers(formula)) {
      if (!isValueThreshold(formula, token)) continue;
      const unit = inferUnit(formula, token, cKind);
      out.push({
        id: `value:${name}:${token.index}`,
        where: "value",
        name,
        label: labelOf(name, typeof worked === "object" ? worked : undefined),
        value: token.value,
        ...(unit === undefined ? {} : { unit }),
        formula,
      });
    }
  }
  return out;
}

/** Replaces selected numeric tokens by token index, leaving the rest of the formula untouched. */
export function replaceNumbers(
  formula: string,
  edits: ReadonlyMap<number, number>,
): { readonly formula: string; readonly changed: boolean } {
  const tokens = scanNumbers(formula);
  const targets = tokens
    .filter((token) => edits.has(token.index))
    .toSorted((a, b) => b.start - a.start);
  let next = formula;
  let changed = false;
  for (const token of targets) {
    const value = edits.get(token.index)!;
    const text = String(value);
    if (text === token.raw) continue;
    next = `${next.slice(0, token.start)}${text}${next.slice(token.end)}`;
    changed = true;
  }
  return { formula: next, changed };
}
