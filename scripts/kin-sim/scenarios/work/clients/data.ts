import { fixture, rule, type Fixture } from "../read-states.ts";
import { object, shapedAnswer, rows } from "../shaped-answers.ts";
import { clients } from "../surfaces.ts";

const testName =
  "Mossbank Community Health and the Northshore Outpatient Intake Improvement Partnership";
export function clientData(mode: "empty" | "one" | "many" | "huge") {
  const shape = (value: Readonly<Record<string, unknown>>) => {
    const seeded = rows(value.parties);
    const first = seeded.find(({ key }) => key === "C-1");
    if (first === undefined) throw new Error("Expected the Lumen Grove lifecycle client C-1");
    const parties = mode === "empty" ? [] : [first];
    return { ...value, parties, total: parties.length, nextCursor: null };
  };
  const huge: NonNullable<Fixture["setup"]> = async (sim) => {
    const value = object(await sim.rpc("owner", clients.method, {}));
    const first = rows(value.parties).find(({ key }) => key === "C-1");
    if (first === undefined) throw new Error("Expected the Lumen Grove lifecycle client C-1");
    const total = 220;
    const parties = Array.from({ length: total }, (_, i) => ({
      ...first,
      recordId: `rec_sim_work_client_${i + 1}`,
      key: `C-${1000 + i}`,
      name: `${testName} ${i + 1}`,
    }));
    await sim.setRules(
      [2, 3, 1].map((page) => ({
        ...rule(
          clients.method,
          {
            kind: "replace",
            value: {
              ...value,
              parties: parties.slice((page - 1) * 80, page * 80),
              total,
              nextCursor: page === 3 ? null : `work-clients-${page + 1}`,
            },
          },
          page === 1 ? undefined : { cursor: `work-clients-${page}` },
        ),
        id: `work.clients.huge.page-${page}`,
      })),
    );
  };
  return fixture({
    id: `work.clients.${mode}`,
    title: `Clients: ${mode}`,
    as: "owner",
    covers:
      mode === "empty"
        ? ["web.clients.notice-notice-2", "phone.clients.nothing"]
        : [`phone.clients.${mode}`],
    open: clients.open,
    ...(mode === "many"
      ? {}
      : mode === "huge"
        ? { setup: huge, proofRules: ["work.clients.huge.page-1"] }
        : { setup: shapedAnswer("owner", clients.method, {}, {}, shape) }),
    marker: {
      text:
        mode === "empty"
          ? "No clients or prospects yet"
          : mode === "one"
            ? "Lumen Grove Clinics"
            : mode === "many"
              ? "Orbit Dental Care"
              : `${testName} 1`,
    },
  });
}
