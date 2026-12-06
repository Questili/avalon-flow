import { fixture, phoneWork, failureAction, rule, type Fixture } from "../read-states.ts";

const method = "kin.work.subscribe";
type Place = "tasks" | "clients" | "docs" | "money";
type State = "loading" | "slow" | "failed" | "refused";

export function placeGate(place: Place, state: State) {
  const title = place[0]!.toUpperCase() + place.slice(1);
  const base = {
    id: `work.place-${place}.${state}`,
    title: `${title} Work stream: ${state}`,
    as: "owner",
    open: { web: place, phone: `${phoneWork}?show=${place}` },
  } as const;
  const phone = `phone.place.${place}`;
  const web = "web.places-frame-tasks-money-clients-docs";
  let branch: Pick<Fixture, "covers" | "rules" | "marker">;
  switch (state) {
    case "loading":
      branch = {
        covers: [`${phone}.loading`, ...(place === "tasks" ? [`${web}.loading`] : [])],
        rules: [rule(method, { kind: "hang" })],
        marker: { status: `Loading ${title}` },
      };
      break;
    case "slow":
      branch = {
        covers: [`${phone}.loading-slow`],
        rules: [rule(method, { kind: "delay", ms: 40_000 })],
        marker: { status: `Loading ${title}` },
      };
      break;
    case "failed":
      branch = {
        covers: [
          `${phone}.live-failed-offline`,
          ...(place === "tasks"
            ? [`${web}.notice-kin-work-load-failed`, `${web}.failed-kin-work-load-failed.offline`]
            : []),
        ],
        rules: [rule(method, failureAction(method, "offline"))],
        marker: {
          text: "Couldn't load tasks. Check your connection to the server and try again.",
          retry: true,
        },
      };
      break;
    case "refused":
      branch = {
        covers: [
          `${phone}.refused`,
          ...(place === "tasks" ? [`${web}.failed-state-tag-refused`, `${web}.notice-notice`] : []),
        ],
        rules: [rule(method, failureAction(method, "refused"))],
        marker: {
          text: place === "clients" ? "Clients isn't on for you" : "Only the owner can open this",
        },
      };
      break;
  }
  return fixture({ ...base, ...branch });
}
