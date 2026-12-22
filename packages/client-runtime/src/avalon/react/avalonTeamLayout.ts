import { avalonSpaceHome } from "../avalonSpaceHome.ts";
import type {
  AvalonListDefinition,
  AvalonShell,
  AvalonSpaceView,
  AvalonSpaceShapeInput,
  AvalonSpaceShapeResult,
  AvalonSpaceOp,
  AvalonSpaceRegister,
} from "@t3tools/contracts";
import { msg, type M } from "gt-i18n";
import { useRef, useState } from "react";
import { avalonFailure } from "../avalonAnswers.ts";
import { avalonListOpenToTeam, type AvalonListOutcome } from "../avalonLists.ts";
import {
  AVALON_SPACE_COPY,
  avalonSpaceBlockTitle,
  avalonSpaceListView,
  avalonSpaceMorph,
  avalonSpaceMorphs,
  type AvalonSpaceMorph,
} from "../avalonSpace.ts";
import { useTeamFields } from "./avalonTeamFields.ts";
import { AVALON_NAV_ARCHIVED_LABEL } from "../avalonNavCopy.ts";
import { visibleParts } from "./avalonProspectSearch.ts";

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
    "The space will leave everyone’s navigation. Records and layouts stay intact. Owners can restore it from Spaces.",
  ),
  restore: msg("Restore space"),
  archived: AVALON_NAV_ARCHIVED_LABEL,
  confirm: msg("Confirm archive"),
  privateHint: msg(
    "Your records and layout stay intact. You can restore this Space from Archived.",
  ),
};
export const spaceManagementLabel = (view: AvalonSpaceView) =>
  view.privateArchived !== undefined
    ? view.privateArchived
      ? SPACE_MANAGE.restore
      : SPACE_MANAGE.archive
    : view.team?.edit
      ? AVALON_SPACE_COPY.teamLayout
      : null;

type Change = Omit<AvalonSpaceShapeInput, "orgId" | "space">;

/** Whether this sheet offers a new team space, so the app reads list definitions only then. */
export const avalonTeamLayoutCreates = (view: AvalonSpaceView) =>
  view.team?.manage === true && view.team.archived !== true && !view.space.startsWith("team-");

/** The lists a new team space may start from: active company lists shared with the team. */
export const avalonSpaceSourceLists = (
  lists: ReadonlyArray<AvalonListDefinition>,
  shell: AvalonShell | null | undefined,
) =>
  lists.flatMap((def) =>
    def.archivedAt === null && avalonListOpenToTeam(def, shell)
      ? [{ ref: `list:${def.list}` satisfies AvalonSpaceRegister, name: def.name }]
      : [],
  );

export type ArchiveReceipt = Pick<Extract<AvalonSpaceShapeResult, { ok: true }>, "rev" | "receipt">;

export function avalonSpaceArchiveReceipt(team: boolean, m: M): string {
  return team
    ? m(msg({ context: "Space archive receipt" })`Team space archived.`)
    : m(msg({ context: "Space archive receipt" })`Space archived.`);
}

export function useTeamLayout(
  view: AvalonSpaceView,
  shape: (change: Change) => Promise<AvalonListOutcome<AvalonSpaceShapeResult>>,
  close: (created?: string, archived?: ArchiveReceipt) => void,
  m: M,
  newId: () => string,
  lists: ReadonlyArray<AvalonListDefinition>,
  shell: AvalonShell | null | undefined,
) {
  const team = view.team;
  const personal = view.privateArchived !== undefined;
  const [action, setAction] = useState<"create" | "rename" | "archive" | "restore" | null>(
    personal ? (view.privateArchived ? "restore" : "archive") : null,
  );
  const [name, setName] = useState("");
  const [source, setSource] = useState<AvalonSpaceRegister | null>(null);
  const [id] = useState(() => "team-" + newId().replaceAll("-", "").slice(0, 24).toLowerCase());
  const custom = view.space.startsWith("team-");
  const archived = team?.archived === true;
  const pending = useRef(false);
  const failure = m(msg("Couldn’t save this change."));
  const [rev] = useState(personal ? view.rev : team?.rev);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [draft, setDraft] = useState<
    ReadonlyMap<string, { mode: AvalonSpaceMorph; op: AvalonSpaceOp }>
  >(new Map());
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
      problem: avalonFailure(cause, failure, {}, m).text,
    }));
    pending.current = false;
    setBusy(false);
    if (!out.ok) return setProblem(out.problem);
    if (!out.value.ok) return setProblem(out.value.errors[0]?.message ?? failure);
    close(
      change.create?.id,
      change.archive
        ? { rev: out.value.rev, receipt: avalonSpaceArchiveReceipt(!personal, m) }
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
  const layout = avalonSpaceHome(view, m);
  const sources = avalonTeamLayoutCreates(view) ? avalonSpaceSourceLists(lists, shell) : [];
  const chosen = source === null ? null : (sources.find((one) => one.ref === source) ?? null);
  const nameOf = (ref: AvalonSpaceRegister | null) =>
    sources.find((one) => one.ref === ref)?.name.slice(0, 60) ?? "";
  const choose = (ref: AvalonSpaceRegister | null) => {
    setSource(ref);
    setProblem(null);
    if (!name.trim() || name === nameOf(source)) setName(nameOf(ref));
  };
  const blocks =
    archived || view.from !== "starter"
      ? []
      : visibleParts(layout.page?.blocks ?? []).flatMap((block) => {
          if (block.type !== "list" && block.type !== "figure") return [];
          const fields = avalonSpaceListView(view, block.source.list).fields;
          if (!fields.length) return [];
          const current = block.type === "figure" ? "figure" : block.layout;
          const modes = avalonSpaceMorphs(fields).flatMap((mode) => {
            const op = avalonSpaceMorph(view.body, block.id, mode, fields);
            if (!op) return [];
            return [
              {
                label: m(AVALON_SPACE_COPY[mode]),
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
            ? [{ id: block.id, title: avalonSpaceBlockTitle(block), modes }]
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
          hint:
            action === "restore" || action === "rename"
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
