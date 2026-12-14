import type { KinSpaceBlock, KinTriggerSchedule } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { PersonIdentity } from "../chat/KinIdentity.ts";
import { KinScheduled } from "../scheduled/KinScheduled.ts";
import * as Spaces from "../spaces/KinSpaces.ts";

const blockLines = (blocks: ReadonlyArray<KinSpaceBlock>, pad = "  "): string[] =>
  blocks.flatMap((block) => [
    pad +
      (block.title ?? block.id) +
      " · " +
      (block.type === "list" ? block.layout : block.type === "slot" ? block.slot : block.type),
    ...(block.type === "container" ? blockLines(block.blocks, pad + "  ") : []),
  ]);

export const spacesFor = (viewer: PersonIdentity) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const { spaces } = yield* Spaces.list([viewer], viewer.orgId);
      return Stream.fromIterable(spaces).pipe(
        Stream.mapEffect(({ id }) =>
          Effect.gen(function* () {
            const {
              body,
              rev,
              from,
              team,
              processes = [],
            } = yield* Spaces.view([viewer], { orgId: viewer.orgId, space: id, homeOnly: true });
            const workflows = processes.map(({ id, name, rev, status, summary }) => ({
              id,
              name,
              rev,
              status,
              summary,
            }));
            return {
              row: { id, rev, from, body, fields: team?.fields, workflows },
              text: [
                `# ${body.name} (${id})`,
                ...body.pages.flatMap((page) => [
                  page.title ?? page.id,
                  ...blockLines(page.blocks),
                ]),
                ...workflows.map(
                  (flow) => `Workflow: ${flow.name} (${flow.status})\n${flow.summary}`,
                ),
              ].join("\n"),
            };
          }),
        ),
      );
    }),
  );

const timing = (schedule: KinTriggerSchedule) => {
  if (schedule.type === "once") return schedule.runAt;
  if (schedule.type === "interval") return `Every ${schedule.everyMs / 60000} minutes`;
  const days = schedule.weekdays
    ?.map((i) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][i])
    .join(", ");
  return `${days || "Daily"} at ${schedule.timeOfDay}`;
};

export const schedulesFor = (viewer: PersonIdentity) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const scheduled = yield* KinScheduled;
      const { orgId } = viewer;
      const { items } = yield* scheduled.list(viewer, { orgId, scope: "everyone" });
      return Stream.fromIterable(items).pipe(
        Stream.mapEffect(({ id }) =>
          Effect.gen(function* () {
            const { item, words } = yield* scheduled.get(viewer, { orgId, id });
            const {
              title,
              owner,
              agent,
              schedule,
              timeZone,
              around,
              nextAt,
              completed,
              pause,
              createdAt,
            } = item;
            const status = completed ? "Finished" : pause ? "Paused" : "Active";
            return {
              row: {
                id,
                title,
                owner,
                agent,
                schedule,
                timeZone,
                around,
                nextAt,
                status,
                createdAt,
                words,
              },
              text: `# ${title} (${status})\n${owner.name} · ${timing(schedule)} · ${timeZone}\n${words}`,
            };
          }),
        ),
      );
    }),
  );
