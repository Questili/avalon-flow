import { fixture, phoneOrg, readState, rule } from "../read-states.ts";

const dates = {
  name: "dates",
  title: "Dates",
  method: "kin.work.dates",
  open: { web: "money?dates=true", phone: `${phoneOrg}/dates` },
  what: "Couldn't load your dates",
  failedId: "web.dates.failed-kin-dates-loadfailed",
};

export function dateRead(state: "loading" | "offline" | "refused" | "empty") {
  if (state === "empty")
    return fixture({
      id: "work.dates.empty",
      title: "An agenda with nothing dated",
      as: "owner",
      open: dates.open,
      covers: [
        "web.dates.empty-props-days-length-0",
        "web.dates.notice-kin-dates-none",
        "web.work-shared-parts-notices-load-failed.empty",
      ],
      rules: [
        rule(dates.method, {
          kind: "replace",
          value: {
            rows: [],
            total: 0,
            nextCursor: null,
            asOf: "2026-12-06T09:00:00.000Z",
          },
        }),
      ],
      marker: { text: "Nothing with a date here" },
    });
  if (state === "refused")
    return readState(
      {
        name: dates.name,
        title: dates.title,
        method: dates.method,
        open: dates.open,
        what: dates.what,
      },
      state,
      ["web.dates.notice-kin-money-onlyowner"],
      {
        text: "Money isn't open to you",
      },
    );
  return readState(
    dates,
    state,
    state === "loading" ? ["web.dates.loading"] : ["web.dates.failed-state-tag-failed"],
  );
}
