import type { KinOrgId, KinSpaceRegister } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { listDef } from "../../work/registers.ts";
import { KIN_OWNER_LEVEL, viewerOfPeople } from "../../work/teamView.ts";
import { customPlan, isSpaceRegister, resolveCustomRegister } from "../customRegisterSource.ts";
import { workFields } from "../workSources.ts";
import type { ListWords, Words } from "./describe.ts";
import type { Process } from "./model.ts";

// The fields a workflow may read on a team list are the ones a team member would see.
const TEAM_SAFE_VIEWER = viewerOfPeople([]);

// A private list is named the same way; its fields still pass the non-money viewer.
const privateOrTeamList = Effect.fn("SpaceProcesses.privateOrTeamList")(function* (
  orgId: KinOrgId,
  ref: KinSpaceRegister,
) {
  return (
    (yield* resolveCustomRegister(orgId, KIN_OWNER_LEVEL, ref)) ??
    (yield* resolveCustomRegister(orgId, KIN_OWNER_LEVEL, ref, "owners"))
  );
});

const listWords = Effect.fn("SpaceProcesses.listWords")(function* (orgId: KinOrgId, ref: string) {
  const def = yield* listDef(orgId, ref.replace(/^list:/, ""));
  if (def === undefined) return undefined;
  const builtIn = ref === "work" || ref === "projects";
  if (!builtIn && !isSpaceRegister(ref)) return undefined;
  const shown = builtIn
    ? yield* workFields(orgId, KIN_OWNER_LEVEL, ref)
    : yield* Effect.flatMap(privateOrTeamList(orgId, ref), (custom) =>
        custom === null
          ? Effect.succeed(null)
          : Effect.map(customPlan(orgId, TEAM_SAFE_VIEWER, custom), (plan) => plan.fields),
      );
  if (shown === null) return undefined;
  const fields = new Map(
    shown.map((field) => {
      const options = new Map((field.options ?? []).map((option) => [option.id, option.name]));
      const label = field.name === "due" ? (def.dueLabel ?? field.label) : field.label;
      return [field.name === "party" ? "client" : field.name, { label, options }] as const;
    }),
  );
  const title = fields.get("title");
  const noun = builtIn && title ? title.label.toLowerCase() : def.noun;
  // A title labelled with the list's own noun would read "the task’s Task".
  if (title && title.label.toLowerCase() === noun.toLowerCase())
    fields.set("title", { ...title, label: "title" });
  return { name: def.name, noun, fields } satisfies ListWords;
});

/** How the screens name each list a workflow reads or writes, for its summary. */
export const workflowWords = Effect.fn("SpaceProcesses.workflowWords")(function* (
  orgId: KinOrgId,
  process: Process,
) {
  const refs = new Set<string>();
  if ("list" in process.start) refs.add(process.start.list);
  const visit = (steps: Process["steps"]): void => {
    for (const step of steps) {
      if ("action" in step && step.action === "createEntry" && typeof step.with.list === "string")
        refs.add(step.with.list);
      else if ("if" in step) visit([...step.then, ...(step.otherwise ?? [])]);
      else if ("forEach" in step) visit(step.steps);
    }
  };
  visit(process.steps);
  for (const steps of Object.values(process.routines ?? {})) visit(steps);
  const words = new Map<string, ListWords>();
  for (const ref of refs) {
    const found = yield* listWords(orgId, ref).pipe(Effect.orElseSucceed(() => undefined));
    if (found) words.set(ref, found);
  }
  return words satisfies Words;
});
