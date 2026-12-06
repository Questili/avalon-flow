import { fixture, rule, type Fixture } from "../read-states.ts";
import { object, rows } from "../shaped-answers.ts";
import { taskRecord } from "../surfaces.ts";

const more = { do: "tap", target: "role:button:More With, project, client and more" } as const;
const client = { do: "tap", target: 'css:button[aria-label^="Client:"]' } as const;
const search = "role:textbox:Find a client";
const parties = "kin.work.parties";

export function taskPlace(
  state: "client" | "searching" | "one" | "huge" | "no-clients" | "pending",
) {
  const steps: NonNullable<Fixture["steps"]>[number][] = [more, client];
  const query = state === "one" ? "Orbit Dental" : state === "huge" ? "Ambermill" : "Mossbank";
  const text = {
    client: "Open Lumen Grove Clinics",
    searching: "Searching…",
    one: "Orbit Dental Care",
    huge: "Type more to narrow",
    "no-clients": "Nothing to pick yet",
    pending: "Client: Lumen Grove Clinics. Change",
  }[state];
  if (state === "searching" || state === "one" || state === "huge")
    steps.push({ do: "type", target: search, value: query });
  if (state === "huge") steps.push({ do: "scroll", target: text });
  if (state === "pending")
    steps.push(
      { do: "tap", target: "role:menuitem:Orbit Dental Care" },
      { do: "scroll", target: `role:button:${text}` },
    );
  return fixture({
    id: `work.task-record.place-${state}`,
    title: `Task client picker: ${state}`,
    as: "owner",
    open: { ...taskRecord.open, phone: `${taskRecord.open.phone} (More → Client)` },
    steps,
    covers: {
      client: ["web.task-record-sheet.menu-6"],
      searching: ["web.task-record-sheet.empty-view-loading-groups-length-0"],
      one: ["web.task-record-sheet.empty-view-loading-groups-length-0.one"],
      huge: ["web.task-record-sheet.empty-view-loading-groups-length-0.huge"],
      "no-clients": ["web.task-record-sheet.empty-value-null-props-choices-length-0-query-trim"],
      pending: ["web.task-record-sheet.pending-kin-work-new-copy-none"],
    }[state],
    ...(state === "searching" || state === "huge" || state === "no-clients"
      ? {
          setup: async (sim) => {
            const item = object(await sim.rpc("owner", taskRecord.method, taskRecord.match));
            const live = object(await sim.rpc("owner", parties, {}));
            const { party: _party, project: _project, ...withoutPlace } = item;
            const [first] = rows(live.parties);
            if (first === undefined) throw new Error("Expected a client in the lifecycle seed");
            const answer = {
              ...live,
              parties:
                state === "huge"
                  ? Array.from({ length: 30 }, (_, i) => ({
                      ...first,
                      key: `C-${i + 801}`,
                      recordId: `rec_sim_client_pick_${i + 1}`,
                      name: `Ambermill ${i + 1} intake clinic; review the patient card after printing`,
                    }))
                  : [],
              total: state === "huge" ? 140 : 0,
              nextCursor: state === "huge" ? "ambermill-clients-page-2" : null,
            };
            await sim.setRules([
              rule(taskRecord.method, { kind: "replace", value: withoutPlace }, taskRecord.match),
              rule(
                parties,
                state === "searching" ? { kind: "hang" } : { kind: "replace", value: answer },
                state === "no-clients" ? undefined : { text: query },
              ),
            ]);
          },
        }
      : state === "pending"
        ? {
            rules: [
              rule(
                "kin.work.update",
                { kind: "hang" },
                { key: taskRecord.match.key, party: "C-2" },
              ),
            ],
          }
        : {}),
    marker: state === "pending" ? { button: text, disabled: true } : { text },
  });
}
