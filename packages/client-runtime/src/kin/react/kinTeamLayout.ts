import { kinSpaceHome } from "../kinSpaceHome.ts";
import type {
  KinSpaceView,
  KinSpaceShapeInput,
  KinSpaceShapeResult,
  KinSpaceOp,
} from "@t3tools/contracts";
import { msg, type M } from "gt-i18n";
import { useRef, useState } from "react";
import { kinFailure } from "../kinAnswers.ts";
import type { KinListOutcome } from "../kinLists.ts";
import {
  KIN_SPACE_COPY,
  kinSpaceBlockTitle,
  kinSpaceListView,
  kinSpaceMorph,
  kinSpaceMorphs,
  type KinSpaceMorph,
} from "../kinSpace.ts";
import { useTeamFields } from "./kinTeamFields.ts";
import { visibleParts } from "./kinProspectSearch.ts";

export const SPACE_MANAGE = {
  create: msg("New team space"),
  createHint: msg(
    "Start with the same records and a fresh layout. Everyone keeps their existing access.",
  ),
  name: msg("Space name"),
  rename: msg("Rename space"),
  archive: msg("Archive space"),
  archiveHint: msg(
    "The space will leave everyone’s navigation. Records and layouts stay intact. Owners can restore it from Spaces.",
  ),
  restore: msg("Restore space"),
  archived: msg("Archived"),
  confirm: msg("Confirm archive"),
};
type Change = Omit<KinSpaceShapeInput, "orgId" | "space">;
export function useTeamLayout(
  view: KinSpaceView,
  shape: (change: Change) => Promise<KinListOutcome<KinSpaceShapeResult>>,
  close: () => void,
  m: M,
  newId: () => string,
) {
  const team = view.team;
  const [action, setAction] = useState<"create" | "rename" | "archive" | null>(null);
  const [name, setName] = useState("");
  const [id] = useState(() => "team-" + newId().replaceAll("-", "").slice(0, 24).toLowerCase());
  const custom = view.space.startsWith("team-");
  const archived = team?.archived === true;
  const pending = useRef(false);
  const failure = m(msg("Couldn’t save this change."));
  const [rev] = useState(team?.rev);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [draft, setDraft] = useState<ReadonlyMap<string, { mode: KinSpaceMorph; op: KinSpaceOp }>>(
    new Map(),
  );
  const [confirm, setConfirm] = useState<string | null>(null);
  const submit = async (change: Change) => {
    if (!team?.edit || pending.current || rev === undefined) return;
    pending.current = true;
    setBusy(true);
    setProblem(null);
    const out = await shape({ ...change, team: true, rev }).catch((cause: unknown) => ({
      ok: false as const,
      problem: kinFailure(cause, failure, {}, m).text,
    }));
    pending.current = false;
    setBusy(false);
    if (!out.ok) return setProblem(out.problem);
    if (!out.value.ok) return setProblem(out.value.errors[0]?.message ?? failure);
    close();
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
                        run: () =>
                          archived ? void submit({ archive: false }) : setAction("archive"),
                      }
                    : {
                        label: m(SPACE_MANAGE.create),
                        run: () => {
                          setName("");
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
            action === "rename"
              ? null
              : m(action === "create" ? SPACE_MANAGE.createHint : SPACE_MANAGE.archiveHint),
          submit: m(action === "archive" ? SPACE_MANAGE.confirm : SPACE_MANAGE[action]),
          input:
            action === "archive"
              ? null
              : { label: m(SPACE_MANAGE.name), value: name, change: setName },
          valid:
            action === "archive" ||
            (!!name.trim() && (action === "create" || name.trim() !== view.body.name)),
          cancel: () => {
            setAction(null);
            setProblem(null);
          },
          save: () =>
            void submit(
              action === "archive"
                ? { archive: true }
                : action === "create"
                  ? { create: { id, name: name.trim() } }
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
