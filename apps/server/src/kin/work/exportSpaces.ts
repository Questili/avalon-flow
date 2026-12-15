import type { KinSpaceBlock, KinTriggerSchedule } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import type { PersonIdentity } from "../chat/KinIdentity.ts";
import { KinScheduled } from "../scheduled/KinScheduled.ts";
import * as Spaces from "../spaces/KinSpaces.ts";
import { KIN_OWNER_LEVEL } from "./teamView.ts";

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
      const { spaces } = yield* Spaces.listForExport([viewer], viewer.orgId);
      const sql = yield* SqlClient.SqlClient;
      return Stream.fromIterable(spaces).pipe(
        Stream.mapEffect(({ id, archived }) =>
          Effect.gen(function* () {
            const {
              body,
              rev,
              from,
              team,
              processes = [],
              history: firstHistory,
              historyBefore,
              people,
            } = yield* Spaces.view([viewer], { orgId: viewer.orgId, space: id, homeOnly: true });
            const history = [...firstHistory];
            let cursor = historyBefore;
            for (let page = 0; page < 1000 && cursor !== undefined; page += 1) {
              const next = yield* Spaces.history([viewer], {
                orgId: viewer.orgId,
                space: id,
                before: cursor,
              });
              history.push(...next.notes);
              cursor = next.next;
            }
            const names = new Map(people.map((p) => [p.id, p.name] as const));
            const teamHistory: typeof history = [];
            if (team !== undefined && team.rev > 0) {
              let before: number | undefined;
              for (let step = 0; step < 1000 && (step === 0 || before !== undefined); step += 1) {
                const page = yield* Spaces.viewWithMeta(
                  [viewer],
                  { orgId: viewer.orgId, space: id, homeOnly: true },
                  KIN_OWNER_LEVEL,
                  false,
                  { team: true, ...(before === undefined ? {} : { before }) },
                ).pipe(Effect.option);
                if (Option.isNone(page)) break;
                teamHistory.push(...page.value.view.history);
                before = page.value.view.historyBefore;
              }
            }
            // historyOf labels every human edit "you"; resolve team layout authors to their real names.
            let namedTeamHistory = teamHistory;
            if (teamHistory.length > 0) {
              const revs = teamHistory.map((note) => note.rev);
              const authors = new Map(
                (yield* sql<{ rev: number; setBy: string }>`SELECT rev, set_by AS "setBy"
                  FROM kin_space_shapes
                  WHERE org_id = ${viewer.orgId} AND space_id = ${id} AND person_id = ''
                    AND rev IN ${sql.in(revs)}`).map((row) => [row.rev, row.setBy] as const),
              );
              namedTeamHistory = teamHistory.map((note) => {
                const setBy = authors.get(note.rev);
                if (setBy === undefined) return note;
                const by = names.get(setBy) ?? (setBy.startsWith("agent:") ? note.by : "teammate");
                return { ...note, by };
              });
            }
            const editors = (team?.editors ?? []).map((pid) => names.get(`person:${pid}`) ?? pid);
            const workflows = processes.map(
              ({
                id,
                name,
                rev,
                status,
                summary,
                otherMaker,
                manual,
                recordList,
                listArchived,
              }) => ({
                id,
                name,
                rev,
                status,
                summary,
                ...(otherMaker === undefined ? {} : { otherMaker }),
                ...(manual ? { manual: true } : {}),
                ...(recordList === undefined ? {} : { recordList }),
                ...(listArchived ? { listArchived: true } : {}),
              }),
            );
            return {
              row: {
                id,
                rev,
                from,
                ...(archived ? { archived: true } : {}),
                body,
                fields: team?.fields,
                ...(editors.length > 0 ? { editors } : {}),
                workflows,
                ...(history.length > 0 ? { history } : {}),
                ...(namedTeamHistory.length > 0 ? { teamHistory: namedTeamHistory } : {}),
              },
              text: [
                `# ${body.name} (${id})${archived ? " [archived]" : ""}`,
                ...(editors.length > 0 ? [`Editors: ${editors.join(", ")}`] : []),
                ...body.pages.flatMap((page) => [
                  page.title ?? page.id,
                  ...blockLines(page.blocks),
                ]),
                ...workflows.map(
                  (flow) =>
                    `Workflow: ${flow.name} (${flow.status}${flow.otherMaker ? `, by ${flow.otherMaker}` : ""})${flow.summary ? `\n${flow.summary}` : ""}`,
                ),
                ...history.map(
                  (note) =>
                    `Layout rev ${note.rev} (${note.at}) by ${note.by} (${note.via})${note.why ? `: ${note.why}` : ""}`,
                ),
                ...namedTeamHistory.map(
                  (note) => `Team layout rev ${note.rev} (${note.at}) by ${note.by} (${note.via})`,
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
