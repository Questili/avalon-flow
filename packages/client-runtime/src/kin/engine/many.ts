import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  KinEngineCommand,
  KinEngineDoable,
  KinEngineManyApplied,
  KinEngineManyApplyInput,
  KinEngineManyChange,
  KinEngineManyCheck,
  KinEngineManyCheckInput,
  KinEngineManyHeld,
  KinEngineManyHeldInput,
  KinEngineManyOptions,
  KinEngineManyOptionsInput,
  KinEngineManyPick,
  KinEngineManyUndoInput,
  KinEngineManyUndone,
  KinEnginePageInput,
  KinOrgId,
} from "@t3tools/contracts";
import { msg, mSource, part, plural, type M } from "gt-i18n";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { createKinRpcCommand } from "../kinAccess.ts";
import { kinSchedule } from "../react/kinPeopleHooks.ts";
import type { KinHookApp } from "../react/kinHookApp.ts";
import type { KinEngineAnswer } from "./act.ts";
import { KIN_ENGINE_COPY } from "./copy.ts";
import {
  kinFieldSent,
  kinFormStart,
  type KinDraftValue,
  type KinEngineDraft,
  type KinFormContext,
} from "./forms.ts";
import { kinCaller, type KinCall } from "./importing.ts";
import type { KinViewQuery } from "./lists.ts";
import type { KinExportList } from "./transfer.ts";

/** The words for one change to many. What the records are called comes from their Space. */
export const KIN_MANY_COPY = {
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
export function kinManySays(
  check: KinEngineManyCheck,
  does: KinManyWay["does"] | { readonly give: string },
  m: M,
): ReadonlyArray<string> {
  const copy = KIN_MANY_COPY;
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
export const kinManyStayed = (check: Pick<KinEngineManyCheck, "stays">) =>
  check.stays.reduce((sum, group) => sum + group.count, 0);

/** The names of those that stay for one reason, as many as fit on a line or two. */
export function kinManyNames(stay: KinEngineManyCheck["stays"][number], m: M): string {
  const shown = stay.records.slice(0, 5).map((one) => one.title);
  const left = stay.count - shown.length;
  return [...shown, ...(left > 0 ? [m(KIN_MANY_COPY.more(left))] : [])].join(", ");
}

/** Why some or all stayed as they are after an Undo, or null when all of it went back. */
export const kinManyUndoSaid = (answer: KinManyUndone, m: M): string | null => {
  if (!answer.ok) return answer.problem;
  const { changes, stays } = answer.undone;
  const [first] = stays;
  return first === undefined
    ? null
    : m(KIN_MANY_COPY.someBack(changes, kinManyStayed(answer.undone), first.say));
};

/** Which records of a list are chosen: these, or all it holds but these. */
export interface KinManyChosen {
  readonly all: boolean;
  readonly ids: ReadonlySet<string>;
}
export const KIN_MANY_NONE: KinManyChosen = { all: false, ids: new Set() };
export const KIN_MANY_ALL: KinManyChosen = { all: true, ids: new Set() };

/** What was chosen in a list, under the search and filters it was chosen in. */
export interface KinManyHeld {
  readonly under: string;
  readonly what: KinManyChosen;
}
type Narrowing = Pick<KinViewQuery, "search" | "filters">;
const kinManyUnder = ({ search, filters }: Narrowing) => JSON.stringify([search, filters]);
export const kinManyHold = (query: Narrowing, what: KinManyChosen): KinManyHeld => ({
  under: kinManyUnder(query),
  what,
});
/** Another search or filter holds other records, so what was chosen before is let go. */
export const kinManyHeld = (query: Narrowing, held: KinManyHeld | undefined): KinManyChosen =>
  held?.under === kinManyUnder(query) ? held.what : KIN_MANY_NONE;

export const kinManyHas = ({ all, ids }: KinManyChosen, id: string) => ids.has(id) !== all;
export const kinManyCount = ({ all, ids }: KinManyChosen, total: number) =>
  all ? Math.max(0, total - ids.size) : ids.size;
export function kinManyToggle(chosen: KinManyChosen, id: string): KinManyChosen {
  const ids = new Set(chosen.ids);
  if (!ids.delete(id)) ids.add(id);
  return { ...chosen, ids };
}
/** Everything a list holds is what its search and filters match, whether it is on screen or not. */
export function kinManyPick(
  space: string,
  { ask }: Pick<KinExportList, "ask">,
  { all, ids }: KinManyChosen,
): KinEngineManyPick {
  if (!all) return { _tag: "some", ids: [...ids] };
  const { sort: _, ...list } = ask;
  return { _tag: "list", space, ...list, ...(ids.size === 0 ? {} : { without: [...ids] }) };
}

/** One thing that can be done to all of them, with what it asks. */
export interface KinManyWay {
  readonly id: string;
  readonly label: string;
  readonly does: "set" | "move" | "remove";
  readonly asks: KinEngineDoable["asks"];
}
export const kinManyWays = ({
  can,
}: Pick<KinEngineManyOptions, "can">): ReadonlyArray<KinManyWay> =>
  can.flatMap((one): ReadonlyArray<KinManyWay> => {
    if (one.id === "reverse") return [{ id: "remove", label: one.label, does: "remove", asks: [] }];
    if (one.id !== "edit")
      return [{ id: `move:${one.id}`, label: one.label, does: "move", asks: one.asks }];
    return one.asks.map((field) => {
      const { start: _start, applies: _applies, more: _more, ...asked } = field;
      return { id: `set:${field.name}`, label: field.label, does: "set", asks: [asked] };
    });
  });

type Asked =
  | { readonly ok: true; readonly change: KinEngineManyChange }
  | { readonly ok: false; readonly problems: Readonly<Record<string, string>> };
/** The change as the host takes it, or what is wrong with what was typed. */
export function kinManyChange(
  way: KinManyWay,
  draft: KinEngineDraft,
  context: KinFormContext = {},
): Asked {
  if (way.does === "remove") return { ok: true, change: { _tag: "remove" } };
  const problems: Record<string, string> = {};
  const fields: Record<string, Extract<KinEngineManyChange, { _tag: "set" }>["with"][string]> = {};
  for (const field of way.asks) {
    const read = kinFieldSent(field, draft[field.name], context);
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

export interface KinManyCalls {
  readonly options: KinCall<KinEngineManyOptionsInput, KinEngineManyOptions>;
  readonly check: KinCall<KinEngineManyCheckInput, KinEngineManyCheck>;
  readonly apply: KinCall<KinEngineManyApplyInput, KinEngineManyApplied>;
  readonly undo: KinCall<KinEngineManyUndoInput, KinEngineManyUndone>;
  readonly held: KinCall<KinEngineManyHeldInput, KinEngineManyHeld>;
}

export function makeKinEngineMany<R, ER>(app: KinHookApp<R, ER>) {
  const { runtime } = app;
  const client = {
    options: createKinRpcCommand<R, ER, "kin.engine.many.options", KinEngineManyOptionsInput>(
      runtime,
      { label: "kin:engine:many:options", tag: "kin.engine.many.options" },
    ),
    check: createKinRpcCommand<R, ER, "kin.engine.many.check", KinEngineManyCheckInput>(runtime, {
      label: "kin:engine:many:check",
      tag: "kin.engine.many.check",
    }),
    apply: createKinRpcCommand<R, ER, "kin.engine.many.apply", KinEngineManyApplyInput>(runtime, {
      label: "kin:engine:many:apply",
      tag: "kin.engine.many.apply",
    }),
    undo: createKinRpcCommand<R, ER, "kin.engine.many.undo", KinEngineManyUndoInput>(runtime, {
      label: "kin:engine:many:undo",
      tag: "kin.engine.many.undo",
    }),
    held: createKinRpcCommand<R, ER, "kin.engine.many.held", KinEngineManyHeldInput>(runtime, {
      label: "kin:engine:many:held",
      tag: "kin.engine.many.held",
    }),
  };
  const readPage = createKinRpcCommand<R, ER, "kin.engine.page", KinEnginePageInput>(runtime, {
    label: "kin:engine:step",
    tag: "kin.engine.page",
  });
  return {
    /**
     * A step from a list as the record's own page has it now, with how many it would add. Working
     * that out for every row of a list nobody asked about would make each of them slow.
     */
    stepNow: async (
      environmentId: EnvironmentId,
      ask: { readonly orgId: KinOrgId; readonly space: string; readonly record: string },
      step: string,
      m: M,
    ): Promise<
      | { readonly ok: true; readonly can: KinEngineDoable }
      | { readonly ok: false; readonly problem: string }
    > => {
      const page = await kinCaller(app, environmentId)(readPage, "Couldn't read this.")(ask);
      if (!page.ok) return { ok: false, problem: page.problem };
      const can = page.value.about?.can.find((one) => one.id === step);
      return can === undefined
        ? { ok: false, problem: m(KIN_ENGINE_COPY.notNow) }
        : { ok: true, can };
    },
    useMayChangeMany: (environmentId: EnvironmentId): boolean =>
      useAtomValue(client.apply.permissionAtom(environmentId)),
    manyCalls: (environmentId: EnvironmentId): KinManyCalls => {
      const call = kinCaller(app, environmentId);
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
      readonly check: KinEngineManyCheck;
      /** Null when there was nothing to save: `check` says why. */
      readonly saved: KinManySaved | null;
    }
  | { readonly ok: false; readonly problem: string; readonly unanswered: boolean };
/** Records move while a change is looked at, so it is looked at again this often before giving up. */
const LOOKS = 3;

/**
 * Looks at one change and saves what of it can be, for a screen that already showed what it does.
 * The same change sent again after no answer came is the same save to the host.
 */
export function makeKinManySend(input: {
  readonly calls: Pick<KinManyCalls, "check" | "apply" | "undo">;
  readonly orgId: KinOrgId;
  readonly newId: () => string;
}) {
  const { calls, orgId } = input;
  let unanswered: {
    readonly key: string;
    readonly check: KinEngineManyCheck;
    readonly requestId: string;
  } | null = null;
  return async (pick: KinEngineManyPick, change: KinEngineManyChange): Promise<SendAnswer> => {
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
      if (answer.ok) return { ok: true, check, saved: kinManySavedAs(calls, orgId, answer.value) };
      if (answer.unanswered === true) unanswered = held;
      refused = answer;
      looks += 1;
    } while (refused.unanswered !== true && looks < LOOKS);
    return failed(refused);
  };
}

const kinManySavedAs = (
  calls: Pick<KinManyCalls, "undo">,
  orgId: KinOrgId,
  { batch, changes, undo }: KinEngineManyApplied,
): KinManySaved => ({
  changes,
  undo: undo
    ? async () => {
        const back = await calls.undo({ orgId, batch });
        return back.ok ? { ok: true, undone: back.value } : back;
      }
    : null,
});

/** Takes all a step added back, and says why when it can't. */
export type KinStepUndo = () => Promise<string | null>;
/**
 * Takes a step that adds one for each of a list. The host keeps all it added as one change, so one
 * Undo takes all of it back.
 */
export function makeKinStepSend(input: Parameters<typeof makeKinManySend>[0]) {
  const send = makeKinManySend(input);
  return async (
    command: Extract<KinEngineCommand, { readonly do: "move" }>,
  ): Promise<{ readonly answer: KinEngineAnswer; readonly undo: KinStepUndo | null }> => {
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
          (async () => {
            const back = await undo();
            return back.ok ? (back.undone.stays[0]?.say ?? null) : back.problem;
          }),
      };
    }
    const [stay] = said.check.stays;
    return {
      answer: {
        _tag: "refused",
        say: stay?.say ?? mSource(KIN_ENGINE_COPY.nothingToAdd),
        step: 0,
        fix: [],
      },
      undo: null,
    };
  };
}

const TYPING_MS = 300;

/** What was saved, for the line that says so and its Undo. */
export interface KinManySaved {
  readonly changes: number;
  /** Null when there is no way back. Answers what stayed behind, or why nothing went back. */
  readonly undo: (() => Promise<KinManyUndone>) | null;
}
export type KinManyUndone =
  | { readonly ok: true; readonly undone: KinEngineManyUndone }
  | { readonly ok: false; readonly problem: string };

/**
 * One change to many, looked at as soon as it is said and saved only as it was shown. Null while
 * nothing is said yet.
 */
export function useKinMany(input: {
  readonly orgId: KinOrgId;
  readonly pick: KinEngineManyPick;
  readonly change: KinEngineManyChange | null;
  readonly online: boolean;
  readonly calls: KinManyCalls;
  readonly newId: () => string;
  readonly onSaved: (saved: KinManySaved) => void;
}) {
  const { calls, change, online, orgId, pick } = input;
  const [attempt, setAttempt] = useState(0);
  const [seen, setSeen] = useState<{
    readonly asked: string;
    readonly answer: Awaited<ReturnType<KinManyCalls["check"]>>;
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
    (at: string, answer: Awaited<ReturnType<KinManyCalls["check"]>> | undefined) => {
      if (answer !== undefined) setSeen({ asked: at, answer, requestId: newId() });
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host what a change would do as it is typed, and drops an answer to an older one
  useEffect(() => {
    if (asked === null) return;
    let current = true;
    const cancel = kinSchedule(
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
      input.onSaved(kinManySavedAs(calls, orgId, answer.value));
    },
  };
}
export type KinMany = ReturnType<typeof useKinMany>;

/** A form for one change to the records of a list: which one, and what it asks. */
export function useKinManyForm(
  input: Omit<Parameters<typeof useKinMany>[0], "change"> & { readonly context: KinFormContext },
) {
  const { calls, orgId, pick } = input;
  const [read, setRead] = useState<{
    readonly at: string;
    readonly options: Awaited<ReturnType<KinManyCalls["options"]>>;
  } | null>(null);
  const [wayId, setWay] = useState<string | null>(null);
  const [draft, setDraft] = useState<KinEngineDraft>({});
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
  const ways = options?.ok === true ? kinManyWays(options.value) : [];
  const way = ways.find((one) => one.id === wayId) ?? null;
  const made = way === null ? null : kinManyChange(way, draft, input.context);
  const said = way !== null && (touched || way.asks.every((field) => !field.need));
  const waits = way?.does === "set" && !touched;
  const many = useKinMany({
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
          : kinFormStart({ id, kind: "", label: "", confirm: false, asks: next.asks }),
      );
    },
    draft,
    put: (name: string, value: KinDraftValue) => {
      setTouched(true);
      setDraft((was) => ({ ...was, [name]: value }));
    },
    problems: touched && made?.ok === false ? made.problems : {},
  };
}

/** What a person still looks after in the Spaces the reader can open. Null until it is known. */
export function useKinHeld(calls: KinManyCalls, orgId: KinOrgId, person: string) {
  const [at, setAt] = useState(0);
  const [read, setRead] = useState<{
    readonly person: string;
    readonly at: number;
    readonly held: KinEngineManyHeld;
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
export const kinHeldLine = (held: KinEngineManyHeld, name: string | null, m: M) =>
  m(
    name === null
      ? KIN_MANY_COPY.youHold(held.count, held.spaces.length)
      : KIN_MANY_COPY.held(name, held.count, held.spaces.length),
  );
