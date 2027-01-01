import { useAtomValue } from "@effect/atom-react";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineCommand,
  AvalonEngineDoable,
  AvalonEnginePageInput,
} from "@t3tools/contracts/avalonEngine";
import type {
  AvalonEngineManyApplied,
  AvalonEngineManyApplyInput,
  AvalonEngineManyChange,
  AvalonEngineManyCheck,
  AvalonEngineManyCheckInput,
  AvalonEngineManyHeld,
  AvalonEngineManyHeldInput,
  AvalonEngineManyOptions,
  AvalonEngineManyOptionsInput,
  AvalonEngineManyPick,
  AvalonEngineManyUndoInput,
  AvalonEngineManyUndone,
} from "@t3tools/contracts/avalonEngineMany";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg, mSource, part, plural, type M } from "gt-i18n";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { createAvalonRpcCommand } from "../avalonAccess.ts";
import { avalonSchedule } from "../react/avalonPeopleHooks.ts";
import type { AvalonHookApp } from "../react/avalonHookApp.ts";
import type { AvalonEngineAnswer } from "./act.ts";
import { avalonUndoFailed, type AvalonUndoUnanswered } from "../avalonUndo.ts";
import { AVALON_ENGINE_COPY, avalonUndoLeft } from "./copy.ts";
import {
  avalonFieldSent,
  avalonFormStart,
  type AvalonDraftValue,
  type AvalonEngineDraft,
  type AvalonFormContext,
} from "./forms.ts";
import { avalonCaller, type AvalonCall } from "./importing.ts";
import type { AvalonViewQuery } from "./lists.ts";
import type { AvalonExportList } from "./transfer.ts";

/** The words for one change to many. What the records are called comes from their Space. */
export const AVALON_MANY_COPY = {
  selectSeveral: msg("Select several"),
  select: (title: string) => msg`Select ${{ title }}`,
  chosen: (count: number) => msg`${{ count }} selected`,
  selectAll: (count: number) => msg`Select all ${{ count }}`,
  selectNone: msg("Select none"),
  change: msg("Change"),
  title: (count: number, name: string) => msg`Change ${{ count }} ${{ name }}`,
  loadingTitle: msg("Change several"),
  what: msg("What to change"),
  choose: msg("Choose one"),
  fields: msg("Fields"),
  actions: msg("Actions"),
  nothing: msg("You can't change any of these."),
  checking: msg("Checking what will change…"),
  willChange: (what: string) => msg`${{ what }} will change.`,
  willGo: (what: string) => msg`${{ what }} will be removed.`,
  willGive: (what: string, name: string) => msg`${{ what }} will go to ${{ name }}.`,
  none: msg("Nothing here will change."),
  same: (count: number) =>
    msg`${plural(
      { count },
      {
        one: part`${{ count }} is that way already.`,
        other: part`${{ count }} are that way already.`,
      },
    )}`,
  cant: (count: number) =>
    msg`${plural(
      { count },
      { one: part`${{ count }} can't change:`, other: part`${{ count }} can't change:` },
    )}`,
  more: (count: number) => msg`and ${{ count }} more`,
  save: (count: number) => msg`Change ${{ count }}`,
  remove: (count: number) => msg`Remove ${{ count }}`,
  give: (count: number) => msg`Hand over ${{ count }}`,
  saved: (count: number) => msg`${{ count }} changed`,
  removed: (count: number) => msg`${{ count }} removed`,
  given: (count: number, name: string) => msg`${{ count }} handed over to ${{ name }}`,
  putBack: msg("Put back"),
  someBack: (count: number, stayed: number, say: string) =>
    msg`${{ count }} put back. ${{ stayed }} stayed as they are: ${{ say }}`,
  stayedAs: (stayed: number, say: string) => msg`${{ stayed }} stayed as they are: ${{ say }}`,
  handOver: msg("Hand over"),
  whoTakes: msg("Who takes them?"),
  youHold: (count: number, spaces: number) =>
    spaces === 1
      ? msg`${plural(
          { count },
          {
            one: part`You look after ${{ count }} open record in 1 Space`,
            other: part`You look after ${{ count }} open records in 1 Space`,
          },
        )}`
      : msg`You look after ${{ count }} open records in ${{ spaces }} Spaces`,
  held: (name: string, count: number, spaces: number) =>
    spaces === 1
      ? msg`${plural(
          { count },
          {
            one: part`${{ name }} still looks after ${{ count }} record in 1 Space`,
            other: part`${{ name }} still looks after ${{ count }} records in 1 Space`,
          },
        )}`
      : msg`${{ name }} still looks after ${{ count }} records in ${{ spaces }} Spaces`,
};
/** What stands under the form: what will change, what is that way already, and what the host adds. */
export function avalonManySays(
  check: AvalonEngineManyCheck,
  does: AvalonManyWay["does"] | { readonly give: string },
  m: M,
): ReadonlyArray<string> {
  const copy = AVALON_MANY_COPY;
  const lead =
    check.changes === 0
      ? copy.none
      : does === "remove"
        ? copy.willGo(check.what)
        : typeof does === "object"
          ? copy.willGive(check.what, does.give)
          : copy.willChange(check.what);
  return [
    m(lead),
    ...(check.same === 0 ? [] : [m(copy.same(check.same))]),
    ...check.notices,
    ...(check.changes === 0 || check.undo.can || check.undo.why === undefined
      ? []
      : [check.undo.why]),
  ];
}
const avalonManyStayed = (check: Pick<AvalonEngineManyCheck, "stays">) =>
  check.stays.reduce((sum, group) => sum + group.count, 0);

/** The names of those that stay for one reason, as many as fit on a line or two. */
export function avalonManyNames(stay: AvalonEngineManyCheck["stays"][number], m: M): string {
  const shown = stay.records.slice(0, 5).map((one) => one.title);
  const left = stay.count - shown.length;
  return [...shown, ...(left > 0 ? [m(AVALON_MANY_COPY.more(left))] : [])].join(", ");
}

/** Why some or all stayed as they are after an Undo, or null when all of it went back. */
export const avalonManyUndoSaid = (answer: AvalonManyUndone, m: M): string | null => {
  if (!answer.ok) return answer.problem;
  const { changes, stayed, stays } = answer.undone;
  const [first] = stays;
  const count = avalonManyStayed(answer.undone);
  if (stayed === undefined)
    return first === undefined ? null : m(AVALON_MANY_COPY.someBack(changes, count, first.say));
  const stay = first && m(AVALON_MANY_COPY.stayedAs(count, first.say));
  return avalonUndoLeft({ stays: stay, stayed }, m);
};

/** The same for a notice, which offers an Undo that got no answer again. */
export const avalonManyUndoHow = (
  answer: AvalonManyUndone,
  m: M,
): string | AvalonUndoUnanswered | null =>
  answer.ok ? avalonManyUndoSaid(answer, m) : avalonUndoFailed(answer);

/** Which records of a list are chosen: these, or all it holds but these. */
export interface AvalonManyChosen {
  readonly all: boolean;
  readonly ids: ReadonlySet<string>;
}
export const AVALON_MANY_NONE: AvalonManyChosen = { all: false, ids: new Set() };
export const AVALON_MANY_ALL: AvalonManyChosen = { all: true, ids: new Set() };

/** What was chosen in a list, under the search and filters it was chosen in. */
export interface AvalonManyHeld {
  readonly under: string;
  readonly what: AvalonManyChosen;
}
type Narrowing = Pick<AvalonViewQuery, "search" | "filters">;
const avalonManyUnder = ({ search, filters }: Narrowing) => JSON.stringify([search, filters]);
export const avalonManyHold = (query: Narrowing, what: AvalonManyChosen): AvalonManyHeld => ({
  under: avalonManyUnder(query),
  what,
});
/** Another search or filter holds other records, so what was chosen before is let go. */
export const avalonManyHeld = (
  query: Narrowing,
  held: AvalonManyHeld | undefined,
): AvalonManyChosen => (held?.under === avalonManyUnder(query) ? held.what : AVALON_MANY_NONE);

export const avalonManyHas = ({ all, ids }: AvalonManyChosen, id: string) => ids.has(id) !== all;
export const avalonManyCount = ({ all, ids }: AvalonManyChosen, total: number) =>
  all ? Math.max(0, total - ids.size) : ids.size;
/** Whether one tap lets go of them all: with nothing left out, or after leaving some out of all. */
export const avalonManyLetsGo = (chosen: AvalonManyChosen, total: number) =>
  chosen.all || avalonManyCount(chosen, total) === total;
export function avalonManyToggle(chosen: AvalonManyChosen, id: string): AvalonManyChosen {
  const ids = new Set(chosen.ids);
  if (!ids.delete(id)) ids.add(id);
  return { ...chosen, ids };
}
/** Everything a list holds is what its search and filters match, whether it is on screen or not. */
export function avalonManyPick(
  space: string,
  { ask }: Pick<AvalonExportList, "ask">,
  { all, ids }: AvalonManyChosen,
): AvalonEngineManyPick {
  if (!all) return { _tag: "some", ids: [...ids] };
  const { sort: _, ...list } = ask;
  return { _tag: "list", space, ...list, ...(ids.size === 0 ? {} : { without: [...ids] }) };
}

/** One thing that can be done to all of them, with what it asks. */
export interface AvalonManyWay {
  readonly id: string;
  readonly label: string;
  readonly does: "set" | "move" | "remove";
  readonly asks: AvalonEngineDoable["asks"];
}
const avalonManyWays = ({
  can,
}: Pick<AvalonEngineManyOptions, "can">): ReadonlyArray<AvalonManyWay> =>
  can.flatMap((one): ReadonlyArray<AvalonManyWay> => {
    if (one.id === "reverse") return [{ id: "remove", label: one.label, does: "remove", asks: [] }];
    if (one.id !== "edit")
      return [{ id: `move:${one.id}`, label: one.label, does: "move", asks: one.asks }];
    return one.asks.map((field) => {
      const { start: _start, applies: _applies, more: _more, ...asked } = field;
      return { id: `set:${field.name}`, label: field.label, does: "set", asks: [asked] };
    });
  });

type Asked =
  | { readonly ok: true; readonly change: AvalonEngineManyChange }
  | { readonly ok: false; readonly problems: Readonly<Record<string, string>> };
/** The change as the host takes it, or what is wrong with what was typed. */
function avalonManyChange(
  way: AvalonManyWay,
  draft: AvalonEngineDraft,
  context: AvalonFormContext = {},
): Asked {
  if (way.does === "remove") return { ok: true, change: { _tag: "remove" } };
  const problems: Record<string, string> = {};
  const fields: Record<string, Extract<AvalonEngineManyChange, { _tag: "set" }>["with"][string]> =
    {};
  for (const field of way.asks) {
    const read = avalonFieldSent(field, draft[field.name], context);
    if (read.ok) fields[field.name] = read.value;
    else problems[field.name] = read.problem;
  }
  if (Object.keys(problems).length > 0) return { ok: false, problems };
  if (way.does === "set") return { ok: true, change: { _tag: "set", with: fields } };
  return {
    ok: true,
    change: {
      _tag: "move",
      by: way.id.slice("move:".length),
      ...(way.asks.length === 0 ? {} : { with: fields }),
    },
  };
}

export interface AvalonManyCalls {
  readonly options: AvalonCall<AvalonEngineManyOptionsInput, AvalonEngineManyOptions>;
  readonly check: AvalonCall<AvalonEngineManyCheckInput, AvalonEngineManyCheck>;
  readonly apply: AvalonCall<AvalonEngineManyApplyInput, AvalonEngineManyApplied>;
  readonly undo: AvalonCall<AvalonEngineManyUndoInput, AvalonEngineManyUndone>;
  readonly held: AvalonCall<AvalonEngineManyHeldInput, AvalonEngineManyHeld>;
}

export function makeAvalonEngineMany<R, ER>(app: AvalonHookApp<R, ER>) {
  const { runtime } = app;
  const client = {
    options: createAvalonRpcCommand<
      R,
      ER,
      "avalon.engine.many.options",
      AvalonEngineManyOptionsInput
    >(runtime, { label: "avalon:engine:many:options", tag: "avalon.engine.many.options" }),
    check: createAvalonRpcCommand<R, ER, "avalon.engine.many.check", AvalonEngineManyCheckInput>(
      runtime,
      {
        label: "avalon:engine:many:check",
        tag: "avalon.engine.many.check",
      },
    ),
    apply: createAvalonRpcCommand<R, ER, "avalon.engine.many.apply", AvalonEngineManyApplyInput>(
      runtime,
      {
        label: "avalon:engine:many:apply",
        tag: "avalon.engine.many.apply",
      },
    ),
    undo: createAvalonRpcCommand<R, ER, "avalon.engine.many.undo", AvalonEngineManyUndoInput>(
      runtime,
      {
        label: "avalon:engine:many:undo",
        tag: "avalon.engine.many.undo",
      },
    ),
    held: createAvalonRpcCommand<R, ER, "avalon.engine.many.held", AvalonEngineManyHeldInput>(
      runtime,
      {
        label: "avalon:engine:many:held",
        tag: "avalon.engine.many.held",
      },
    ),
  };
  const readPage = createAvalonRpcCommand<R, ER, "avalon.engine.page", AvalonEnginePageInput>(
    runtime,
    {
      label: "avalon:engine:step",
      tag: "avalon.engine.page",
    },
  );
  return {
    /**
     * A step from a list as the record's own page has it now, with how many it would add. Working
     * that out for every row of a list nobody asked about would make each of them slow.
     */
    stepNow: async (
      environmentId: EnvironmentId,
      ask: { readonly orgId: AvalonOrgId; readonly space: string; readonly record: string },
      step: string,
      m: M,
    ): Promise<
      | { readonly ok: true; readonly can: AvalonEngineDoable }
      | { readonly ok: false; readonly problem: string }
    > => {
      const page = await avalonCaller(app, environmentId)(readPage, "Couldn't read this.")(ask);
      if (!page.ok) return { ok: false, problem: page.problem };
      const can = page.value.about?.can.find((one) => one.id === step);
      return can === undefined
        ? { ok: false, problem: m(AVALON_ENGINE_COPY.notNow) }
        : { ok: true, can };
    },
    useMayChangeMany: (environmentId: EnvironmentId): boolean =>
      useAtomValue(client.apply.permissionAtom(environmentId)),
    manyCalls: (environmentId: EnvironmentId): AvalonManyCalls => {
      const call = avalonCaller(app, environmentId);
      return {
        options: call(client.options, "Couldn't read these."),
        check: call(client.check, "Couldn't check these."),
        apply: call(client.apply, "Couldn't save this."),
        undo: call(client.undo, "Couldn't undo this."),
        held: call(client.held, "Couldn't read what they look after."),
      };
    },
  };
}

type SendAnswer =
  | {
      readonly ok: true;
      readonly check: AvalonEngineManyCheck;
      /** Null when there was nothing to save: `check` says why. */
      readonly saved: AvalonManySaved | null;
    }
  | { readonly ok: false; readonly problem: string; readonly unanswered: boolean };
/** Records move while a change is looked at, so it is looked at again this often before giving up. */
const LOOKS = 3;

/**
 * Looks at one change and saves what of it can be, for a screen that already showed what it does.
 * The same change sent again after no answer came is the same save to the host.
 */
export function makeAvalonManySend(input: {
  readonly calls: Pick<AvalonManyCalls, "check" | "apply" | "undo">;
  readonly orgId: AvalonOrgId;
  readonly newId: () => string;
}) {
  const { calls, orgId } = input;
  let unanswered: {
    readonly key: string;
    readonly check: AvalonEngineManyCheck;
    readonly requestId: string;
  } | null = null;
  return async (
    pick: AvalonEngineManyPick,
    change: AvalonEngineManyChange,
  ): Promise<SendAnswer> => {
    const key = JSON.stringify([pick, change]);
    const failed = (answer: { readonly problem: string; readonly unanswered?: boolean }) =>
      ({ ok: false, problem: answer.problem, unanswered: answer.unanswered === true }) as const;
    let refused: { readonly problem: string; readonly unanswered?: boolean };
    let looks = 0;
    do {
      let held = unanswered?.key === key ? unanswered : null;
      unanswered = null;
      if (held === null) {
        const seen = await calls.check({ orgId, pick, change });
        if (!seen.ok) return failed(seen);
        if (seen.value.changes === 0) return { ok: true, check: seen.value, saved: null };
        held = { key, check: seen.value, requestId: input.newId() };
      }
      const { check, requestId } = held;
      const answer = await calls.apply({
        orgId,
        pick,
        change,
        requestId,
        fingerprint: check.fingerprint,
      });
      if (answer.ok)
        return { ok: true, check, saved: avalonManySavedAs(calls, orgId, answer.value) };
      if (answer.unanswered === true) unanswered = held;
      refused = answer;
      looks += 1;
    } while (refused.unanswered !== true && looks < LOOKS);
    return failed(refused);
  };
}

const avalonManySavedAs = (
  calls: Pick<AvalonManyCalls, "undo">,
  orgId: AvalonOrgId,
  { batch, changes, undo }: AvalonEngineManyApplied,
): AvalonManySaved => ({
  changes,
  undo: undo
    ? async () => {
        const back = await calls.undo({ orgId, batch });
        return back.ok ? { ok: true, undone: back.value } : back;
      }
    : null,
});

/** Takes all a step added back, and says why when it can't. */
export type AvalonStepUndo = (m: M) => Promise<string | AvalonUndoUnanswered | null>;
/**
 * Takes a step that adds one for each of a list. The host keeps all it added as one change, so one
 * Undo takes all of it back.
 */
export function makeAvalonStepSend(input: Parameters<typeof makeAvalonManySend>[0]) {
  const send = makeAvalonManySend(input);
  return async (
    command: Extract<AvalonEngineCommand, { readonly do: "move" }>,
  ): Promise<{ readonly answer: AvalonEngineAnswer; readonly undo: AvalonStepUndo | null }> => {
    const said = await send(
      { _tag: "some", ids: [command.id] },
      {
        _tag: "move",
        by: command.by,
        ...(command.with === undefined ? {} : { with: command.with }),
      },
    );
    if (!said.ok)
      return {
        answer: { _tag: "unsent", say: said.problem, retry: said.unanswered },
        undo: null,
      };
    if (said.saved !== null) {
      const { undo } = said.saved;
      return {
        answer: { _tag: "done", seq: 0, wrote: [] },
        undo:
          undo &&
          (async (m) => {
            const back = await undo();
            if (!back.ok) return avalonUndoFailed(back);
            const { stayed, stays } = back.undone;
            return avalonUndoLeft({ stays: stays[0]?.say, stayed }, m);
          }),
      };
    }
    const [stay] = said.check.stays;
    return {
      answer: {
        _tag: "refused",
        say: stay?.say ?? mSource(AVALON_ENGINE_COPY.nothingToAdd),
        step: 0,
        fix: [],
      },
      undo: null,
    };
  };
}

const TYPING_MS = 300;

/** What was saved, for the line that says so and its Undo. */
export interface AvalonManySaved {
  readonly changes: number;
  /** Null when there is no way back. Answers what stayed behind, or why nothing went back. */
  readonly undo: (() => Promise<AvalonManyUndone>) | null;
}
export type AvalonManyUndone =
  | { readonly ok: true; readonly undone: AvalonEngineManyUndone }
  | { readonly ok: false; readonly problem: string; readonly retry?: boolean };

/**
 * One change to many, looked at as soon as it is said and saved only as it was shown. Null while
 * nothing is said yet.
 */
export function useAvalonMany(input: {
  readonly orgId: AvalonOrgId;
  readonly pick: AvalonEngineManyPick;
  readonly change: AvalonEngineManyChange | null;
  readonly online: boolean;
  readonly calls: AvalonManyCalls;
  readonly newId: () => string;
  readonly onSaved: (saved: AvalonManySaved) => void;
}) {
  const { calls, change, online, orgId, pick } = input;
  const [attempt, setAttempt] = useState(0);
  const [seen, setSeen] = useState<{
    readonly asked: string;
    readonly answer: Awaited<ReturnType<AvalonManyCalls["check"]>>;
    /** One for each look, so sending it again after a lost reply never saves it twice. */
    readonly requestId: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const sending = useRef(false);
  const asked = change === null || !online ? null : JSON.stringify([attempt, pick, change]);
  const look = useEffectEvent(() =>
    change === null ? undefined : calls.check({ orgId, pick, change }),
  );
  const { newId } = input;
  const keep = useEffectEvent(
    (at: string, answer: Awaited<ReturnType<AvalonManyCalls["check"]>> | undefined) => {
      if (answer !== undefined) setSeen({ asked: at, answer, requestId: newId() });
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host what a change would do as it is typed, and drops an answer to an older one
  useEffect(() => {
    if (asked === null) return;
    let current = true;
    const cancel = avalonSchedule(
      () =>
        void look()?.then((answer) => {
          if (current) keep(asked, answer);
        }),
      TYPING_MS,
    );
    return () => {
      current = false;
      cancel();
    };
  }, [asked]);

  const held = seen !== null && seen.asked === asked ? seen : null;
  const check = held?.answer.ok === true ? held.answer.value : null;
  return {
    check,
    /** It is being looked at. */
    checking: asked !== null && held === null,
    saving,
    problem: problem ?? (held?.answer.ok === false ? held.answer.problem : null),
    retry: () => {
      setProblem(null);
      setAttempt((n) => n + 1);
    },
    save: async () => {
      if (check === null || held === null || change === null || sending.current || !online) return;
      sending.current = true;
      setSaving(true);
      setProblem(null);
      const answer = await calls.apply({
        orgId,
        pick,
        change,
        fingerprint: check.fingerprint,
        requestId: held.requestId,
      });
      sending.current = false;
      setSaving(false);
      if (!answer.ok) {
        // What it said a moment ago may not hold any more, so it is looked at again.
        setProblem(answer.problem);
        setAttempt((n) => n + 1);
        return;
      }
      input.onSaved(avalonManySavedAs(calls, orgId, answer.value));
    },
  };
}
export type AvalonMany = ReturnType<typeof useAvalonMany>;

/** A form for one change to the records of a list: which one, and what it asks. */
export function useAvalonManyForm(
  input: Omit<Parameters<typeof useAvalonMany>[0], "change"> & {
    readonly context: AvalonFormContext;
  },
) {
  const { calls, orgId, pick } = input;
  const [read, setRead] = useState<{
    readonly at: string;
    readonly options: Awaited<ReturnType<AvalonManyCalls["options"]>>;
  } | null>(null);
  const [wayId, setWay] = useState<string | null>(null);
  const [draft, setDraft] = useState<AvalonEngineDraft>({});
  const [touched, setTouched] = useState(false);
  const ask = useEffectEvent(() => calls.options({ orgId, pick }));
  const at = JSON.stringify(pick);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads what may be done to these records from the host once the form opens
  useEffect(() => {
    let current = true;
    void ask().then((options) => {
      if (current) setRead({ at, options });
    });
    return () => {
      current = false;
    };
  }, [at]);
  const options = read?.at === at ? read.options : null;
  const ways = options?.ok === true ? avalonManyWays(options.value) : [];
  const way = ways.find((one) => one.id === wayId) ?? null;
  const made = way === null ? null : avalonManyChange(way, draft, input.context);
  const said = way !== null && (touched || way.asks.every((field) => !field.need));
  const waits = way?.does === "set" && !touched;
  const many = useAvalonMany({
    ...input,
    change: made?.ok === true && said && !waits ? made.change : null,
  });
  return {
    ...many,
    options,
    ways,
    way,
    pickWay: (id: string) => {
      const next = ways.find((one) => one.id === id);
      setWay(id);
      setTouched(false);
      setDraft(
        next === undefined
          ? {}
          : avalonFormStart(
              { id, kind: "", label: "", confirm: false, asks: next.asks },
              undefined,
              input.context.locale,
            ),
      );
    },
    draft,
    put: (name: string, value: AvalonDraftValue) => {
      setTouched(true);
      setDraft((was) => ({ ...was, [name]: value }));
    },
    problems: touched && made?.ok === false ? made.problems : {},
  };
}

/** What a person still looks after in the Spaces the reader can open. Null until it is known. */
export function useAvalonHeld(calls: AvalonManyCalls, orgId: AvalonOrgId, person: string) {
  const [at, setAt] = useState(0);
  const [read, setRead] = useState<{
    readonly person: string;
    readonly at: number;
    readonly held: AvalonEngineManyHeld;
  }>();
  const ask = useEffectEvent(() => calls.held({ orgId, person }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the count from the host when the page opens and after a handover
  useEffect(() => {
    let current = true;
    void ask().then((answer) => {
      if (current && answer.ok) setRead({ person, at, held: answer.value });
    });
    return () => {
      current = false;
    };
  }, [person, at]);
  const held = read?.person === person && read.held.count > 0 ? read.held : null;
  return { held, reread: () => setAt((count) => count + 1) };
}

/** "Rhea still looks after 14 records in 3 Spaces", said to Rhea herself as "You". */
export const avalonHeldLine = (held: AvalonEngineManyHeld, name: string | null, m: M) =>
  m(
    name === null
      ? AVALON_MANY_COPY.youHold(held.count, held.spaces.length)
      : AVALON_MANY_COPY.held(name, held.count, held.spaces.length),
  );
