import { kinSpaceHome } from "../kinSpaceHome.ts";
import { kinSpaceArchiveWorkflows } from "@t3tools/contracts";
import type {
  KinListDefinition,
  KinShell,
  KinSpaceView,
  KinSpaceShapeInput,
  KinSpaceShapeResult,
  KinSpaceOp,
  KinSpaceRegister,
} from "@t3tools/contracts";
import { msg, type M } from "gt-i18n";
import { useRef, useState } from "react";
import { kinFailure } from "../kinAnswers.ts";
import { kinListOpenToTeam, type KinListOutcome } from "../kinLists.ts";
import {
  KIN_SPACE_COPY,
  kinSpaceBlockTitle,
  kinSpaceListView,
  kinSpaceMorph,
  kinSpaceMorphs,
  type KinSpaceMorph,
} from "../kinSpace.ts";
import { useTeamFields } from "./kinTeamFields.ts";
import { KIN_NAV_ARCHIVED_LABEL } from "../kinNavCopy.ts";
import { visibleParts } from "./kinProspectSearch.ts";

const SPACE_MANAGE = {
  create: msg("New team space"),
  createHint: msg(
    "Start with the same records and a fresh layout. Everyone keeps their existing access.",
  ),
  createListHint: msg(
    "Start with this list’s entries and a fresh layout. Everyone keeps their existing access.",
  ),
  source: msg("Start from"),
  sourceSpace: msg("This space’s records"),
  name: msg("Space name"),
  rename: msg("Rename space"),
  archive: msg("Archive space"),
  archiveHint: msg(
    "The space will leave everyone’s navigation and its active workflows will pause. Records and layouts stay intact. Owners can restore it from Spaces, but workflows stay paused.",
  ),
  restore: msg("Restore space"),
  archived: KIN_NAV_ARCHIVED_LABEL,
  confirm: msg("Confirm archive"),
  willPause: msg("These workflows will pause:"),
  willStopWaiting: msg("Waiting runs on these paused workflows will stop:"),
  nothing: msg("Nothing runs from this Space."),
  privateHint: msg(
    "Your records and layout stay intact. You can restore this Space from Archived.",
  ),
  restoreHint: msg("Workflows stay paused until you resume them individually."),
};
export const spaceManagementLabel = (view: KinSpaceView) =>
  view.privateArchived !== undefined
    ? view.privateArchived
      ? SPACE_MANAGE.restore
      : SPACE_MANAGE.archive
    : view.team?.edit
      ? KIN_SPACE_COPY.teamLayout
      : null;

type Change = Omit<KinSpaceShapeInput, "orgId" | "space">;

/** Whether this sheet offers a new team space, so the app reads list definitions only then. */
export const kinTeamLayoutCreates = (view: KinSpaceView) =>
  view.team?.manage === true && view.team.archived !== true && !view.space.startsWith("team-");

/** The lists a new team space may start from: active company lists shared with the team. */
export const kinSpaceSourceLists = (
  lists: ReadonlyArray<KinListDefinition>,
  shell: KinShell | null | undefined,
) =>
  lists.flatMap((def) =>
    def.archivedAt === null && kinListOpenToTeam(def, shell)
      ? [{ ref: `list:${def.list}` satisfies KinSpaceRegister, name: def.name }]
      : [],
  );

/** Plain-words workflow impact shown before archiving a private or team Space. */
export function kinSpaceArchiveImpact(view: KinSpaceView, m: M): string {
  const workflows = kinSpaceArchiveWorkflows(view.processes);
  const active = workflows.filter((flow) => !flow.pending);
  const waiting = workflows.filter((flow) => flow.pending);
  const parts = [
    ...(active.length > 0
      ? [[m(SPACE_MANAGE.willPause), ...active.map((flow) => flow.name)].join("\n")]
      : []),
    ...(waiting.length > 0
      ? [[m(SPACE_MANAGE.willStopWaiting), ...waiting.map((flow) => flow.name)].join("\n")]
      : []),
  ];
  return parts.length > 0 ? parts.join("\n\n") : m(SPACE_MANAGE.nothing);
}

export type ArchiveReceipt = Pick<Extract<KinSpaceShapeResult, { ok: true }>, "rev" | "receipt">;

export function kinSpaceArchiveReceipt(
  result: Extract<KinSpaceShapeResult, { ok: true }>,
  team: boolean,
  m: M,
): string {
  if (result.pausedWorkflows === undefined) return result.receipt;
  const names = result.pausedWorkflows.join(", ");
  if (names)
    return team
      ? m(msg`Team space archived. Paused: ${{ names }}`)
      : m(msg`Space archived. Paused: ${{ names }}`);
  return team
    ? m(msg({ context: "Space archive receipt" })`Team space archived.`)
    : m(msg({ context: "Space archive receipt" })`Space archived.`);
}

export function useTeamLayout(
  view: KinSpaceView,
  shape: (change: Change) => Promise<KinListOutcome<KinSpaceShapeResult>>,
  close: (created?: string, archived?: ArchiveReceipt) => void,
  m: M,
  newId: () => string,
  lists: ReadonlyArray<KinListDefinition>,
  shell: KinShell | null | undefined,
) {
  const team = view.team;
  const personal = view.privateArchived !== undefined;
  const [action, setAction] = useState<"create" | "rename" | "archive" | "restore" | null>(
    personal ? (view.privateArchived ? "restore" : "archive") : null,
  );
  const [name, setName] = useState("");
  const [source, setSource] = useState<KinSpaceRegister | null>(null);
  const [id] = useState(() => "team-" + newId().replaceAll("-", "").slice(0, 24).toLowerCase());
  const custom = view.space.startsWith("team-");
  const archived = team?.archived === true;
  const pending = useRef(false);
  const failure = m(msg("Couldn’t save this change."));
  const [rev] = useState(personal ? view.rev : team?.rev);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [draft, setDraft] = useState<ReadonlyMap<string, { mode: KinSpaceMorph; op: KinSpaceOp }>>(
    new Map(),
  );
  const [confirm, setConfirm] = useState<string | null>(null);
  const submit = async (change: Change) => {
    if ((!personal && !team?.edit) || pending.current || rev === undefined) return;
    pending.current = true;
    setBusy(true);
    setProblem(null);
    const out = await shape({
      ...change,
      ...(!personal ? { team: true as const } : {}),
      rev,
    }).catch((cause: unknown) => ({
      ok: false as const,
      problem: kinFailure(cause, failure, {}, m).text,
    }));
    pending.current = false;
    setBusy(false);
    if (!out.ok) return setProblem(out.problem);
    if (!out.value.ok) return setProblem(out.value.errors[0]?.message ?? failure);
    close(
      change.create?.id,
      change.archive
        ? { rev: out.value.rev, receipt: kinSpaceArchiveReceipt(out.value, !personal, m) }
        : undefined,
    );
  };
  const fields = useTeamFields(
    view,
    rev,
    m,
    () => {
      setConfirm(null);
      setProblem(null);
    },
    (field) => void submit({ field }),
  );
  const layout = kinSpaceHome(view, m);
  const sources = kinTeamLayoutCreates(view) ? kinSpaceSourceLists(lists, shell) : [];
  const chosen = source === null ? null : (sources.find((one) => one.ref === source) ?? null);
  const nameOf = (ref: KinSpaceRegister | null) =>
    sources.find((one) => one.ref === ref)?.name.slice(0, 60) ?? "";
  const choose = (ref: KinSpaceRegister | null) => {
    setSource(ref);
    setProblem(null);
    if (!name.trim() || name === nameOf(source)) setName(nameOf(ref));
  };
  const blocks =
    archived || view.from !== "starter"
      ? []
      : visibleParts(layout.page?.blocks ?? []).flatMap((block) => {
          if (block.type !== "list" && block.type !== "figure") return [];
          const fields = kinSpaceListView(view, block.source.list).fields;
          if (!fields.length) return [];
          const current = block.type === "figure" ? "figure" : block.layout;
          const modes = kinSpaceMorphs(fields).flatMap((mode) => {
            const op = kinSpaceMorph(view.body, block.id, mode, fields);
            if (!op) return [];
            return [
              {
                label: m(KIN_SPACE_COPY[mode]),
                selected: (draft.get(block.id)?.mode ?? current) === mode,
                choose: () => {
                  const next = new Map(draft);
                  if (mode === current) next.delete(block.id);
                  else next.set(block.id, { mode, op });
                  setDraft(next);
                  setConfirm(null);
                },
              },
            ];
          });
          return modes.length > 1
            ? [{ id: block.id, title: kinSpaceBlockTitle(block), modes }]
            : [];
        });
  const editors = (team?.eligible ?? []).flatMap((personId) => {
    const name = view.people.find((person) => person.id === "person:" + personId)?.name;
    const editorRev = team?.editorRev;
    if (!name || editorRev === undefined) return [];
    const grant = !team?.editors?.includes(personId);
    const key = JSON.stringify([personId, grant, editorRev]);
    return [
      {
        personId,
        name,
        grant,
        confirm: confirm === key,
        choose: () =>
          confirm === key
            ? void submit({ editor: { personId, grant, rev: editorRev } })
            : setConfirm(key),
      },
    ];
  });
  const retiring = action === "archive" || action === "restore";
  return {
    busy,
    problem,
    fields: draft.size === 0 && !archived ? fields : null,
    manage:
      !draft.size && !fields?.form && !action
        ? [
            ...(!archived && view.from === "starter"
              ? [
                  {
                    label: m(SPACE_MANAGE.rename),
                    run: () => {
                      setName(view.body.name);
                      setAction("rename");
                    },
                  },
                ]
              : []),
            ...(team?.manage
              ? [
                  custom
                    ? {
                        label: m(archived ? SPACE_MANAGE.restore : SPACE_MANAGE.archive),
                        run: () => {
                          if (archived) return void submit({ archive: false });
                          setAction("archive");
                        },
                      }
                    : {
                        label: m(SPACE_MANAGE.create),
                        run: () => {
                          setName("");
                          setSource(null);
                          setAction("create");
                        },
                      },
                ]
              : []),
          ]
        : [],
    dialog: action
      ? {
          title: m(SPACE_MANAGE[action]),
          impact: action === "archive" ? kinSpaceArchiveImpact(view, m) : null,
          hint:
            action === "restore"
              ? m(SPACE_MANAGE.restoreHint)
              : action === "rename"
                ? null
                : m(
                    action === "archive"
                      ? personal
                        ? SPACE_MANAGE.privateHint
                        : SPACE_MANAGE.archiveHint
                      : source === null
                        ? SPACE_MANAGE.createHint
                        : SPACE_MANAGE.createListHint,
                  ),
          sources:
            action === "create" && sources.length > 0
              ? {
                  label: m(SPACE_MANAGE.source),
                  options: [
                    {
                      label: m(SPACE_MANAGE.sourceSpace),
                      selected: source === null,
                      choose: () => choose(null),
                    },
                    ...sources.map((one) => ({
                      label: one.name,
                      selected: source === one.ref,
                      choose: () => choose(one.ref),
                    })),
                  ],
                }
              : null,
          submit: m(action === "archive" ? SPACE_MANAGE.confirm : SPACE_MANAGE[action]),
          input: retiring ? null : { label: m(SPACE_MANAGE.name), value: name, change: setName },
          valid:
            retiring ||
            (!!name.trim() &&
              (action === "create"
                ? source === null || chosen !== null
                : name.trim() !== view.body.name)),
          cancel: () => {
            if (personal) return close();
            setAction(null);
            setSource(null);
            setProblem(null);
          },
          save: () =>
            void submit(
              action === "archive"
                ? { archive: true }
                : action === "restore"
                  ? { archive: false }
                  : action === "create"
                    ? { create: { id, name: name.trim(), ...(chosen ? { list: chosen.ref } : {}) } }
                    : { ops: [{ op: "name", name: name.trim() }] },
            ),
        }
      : null,
    canUndo: !archived && view.from === "starter" && (team?.rev ?? 0) > (custom ? 1 : 0),
    parts:
      view.from === "starter" && !draft.size && !fields?.form
        ? layout.choices.map((choice) => ({
            ...choice,
            run: () => void submit(choice.change),
          }))
        : [],
    blocks,
    editors: archived ? [] : editors,
    changed: draft.size > 0,
    save: () => void submit({ ops: [...draft.values()].map((item) => item.op) }),
    undo: () => void submit({ undo: true }),
  };
}
