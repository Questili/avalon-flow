// What a service answers, read as rows: nothing of it is trusted to be there.
import * as Predicate from "effect/Predicate";

/** One row as the service gave it, by what it calls each field. */
export type Row = Readonly<Record<string, unknown>>;
export type Page = {
  readonly rows: ReadonlyArray<Row>;
  /** Where to go on. */
  readonly next?: string | undefined;
  /** The service says that with this page everything it has was listed. */
  readonly whole: boolean;
  /** The moment these rows were true, when it says one. */
  readonly asOf?: number | undefined;
};

/** More than this isn't a list people look through, and would hold up everything else. */
export const MOST_ROWS = 50_000;
export const MOST_PAGES = 1_000;
const LONGEST_ID = 300;

const isRow = (value: unknown): value is Row => Predicate.isObject(value) && !Array.isArray(value);

/** A page, or undefined when the answer isn't one. */
export const readPage = (value: unknown): Page | undefined => {
  if (!isRow(value) || !Array.isArray(value["items"])) return undefined;
  const rows = value["items"];
  if (!rows.every(isRow)) return undefined;
  const { next, whole, asOf } = value;
  const at = typeof asOf === "string" ? Date.parse(asOf) : Number.NaN;
  return {
    rows,
    ...(typeof next === "string" && next !== "" ? { next } : {}),
    whole: whole === true,
    ...(Number.isFinite(at) && at > 0 ? { asOf: at } : {}),
  };
};

/** A row's own id as text, or undefined when it has none to go by. */
export const idOf = (row: Row, key: string): string | undefined => {
  const value = row[key];
  const text =
    typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
  return text === "" || text.length > LONGEST_ID ? undefined : text;
};

/** A row's address there, only when it is a web page's and carries no sign-in. */
export const addressOf = (value: unknown): string | undefined => {
  if (typeof value !== "string" || value.length > 2_000) return undefined;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return undefined;
  }
  return (url.protocol === "https:" || url.protocol === "http:") &&
    url.username === "" &&
    url.password === ""
    ? url.href
    : undefined;
};
