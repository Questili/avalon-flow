/**
 * Tasks as the Tasks place opens on a narrow window (Mine, grouped by whose move), from
 * `kin.first.tasks`. Groups and words follow client-runtime's `kinTasksByMove` and `KIN_TASKS`.
 * It reads again whenever `kin.work.subscribe` says the tasks moved.
 */
import type { KinFirstRpc } from "./kinFirstRpc";
import { kinFirstEscape as esc, kinFirstIcon } from "./kinFirstStyle";

export interface KinFirstTasksData {
  readonly environmentId: string;
  readonly orgId: string;
  readonly rpc: KinFirstRpc;
}

type Place = "needsYou" | "waiting" | "rest" | "noDate" | "comingUp";
/** `KinFirstTasks` in contracts' kinFirstScreen.ts, as the wire carries it. */
interface FirstTasks {
  rows: Array<{
    key: string;
    title: string;
    place: Place;
    due?: string;
    late?: true;
    holder?: string;
    rest?: string;
  }>;
  counts: Record<Place | "doneRecently" | "team", number>;
  ownerLevel: boolean;
}

const GROUPS: ReadonlyArray<readonly [Place, string]> = [
  ["needsYou", "Waiting on you"],
  ["noDate", "No date"],
  ["waiting", "Waiting on others"],
  ["comingUp", "Coming up"],
];

export function renderKinFirstTasks(
  data: KinFirstTasksData,
  head: HTMLElement,
  body: HTMLElement,
  fail: () => void,
) {
  head.insertAdjacentHTML(
    "beforeend",
    `<button class="kf-icon" aria-label="Search" data-kf-replay="Search">${kinFirstIcon("search")}</button><button class="kf-new" data-kf-replay="New task">${kinFirstIcon("plus")}New task</button>`,
  );
  body.innerHTML = `<div class="kf-skel"></div><div class="kf-skel"></div><div class="kf-skel"></div>`;
  const base = `/kin/${encodeURIComponent(data.environmentId)}/${encodeURIComponent(data.orgId)}/tasks`;
  const draw = (first: FirstTasks) => {
    const { counts } = first;
    const mine = counts.needsYou + counts.waiting + counts.noDate + counts.comingUp;
    const groups = GROUPS.flatMap(([place, title]) => {
      const rows = first.rows.filter((row) => row.place === place);
      if (place !== "needsYou" && rows.length === 0 && counts[place] === 0) return [];
      const items =
        place === "needsYou" && rows.length === 0
          ? `<p class="kf-section">No tasks need you right now<br>Nothing late or due. Cards waiting on you are in Chats.</p>`
          : rows
              .map((row) => {
                const parts = [
                  row.holder === undefined ? null : esc(row.holder),
                  row.due === undefined
                    ? null
                    : `<span${row.late ? ' class="kf-late"' : ""}>${esc(row.due)}</span>`,
                  row.rest === undefined ? null : esc(row.rest),
                ].filter((part) => part !== null);
                return `<a class="kf-task" href="${base}?task=${encodeURIComponent(row.key)}"><span class="kf-dot" aria-hidden="true"></span><span class="kf-main"><span>${esc(row.title)}</span>${parts.length === 0 ? "" : `<span class="kf-sub"><span class="kf-text">${parts.join(" · ")}</span></span>`}</span></a>`;
              })
              .join("");
      return [`<p class="kf-group">${title}<b>${counts[place]}</b></p>${items}`];
    });
    body.removeAttribute("aria-busy");
    body.innerHTML = `<div class="kf-tabs" role="tablist"><button class="kf-tab" role="tab" aria-selected="true" data-kf-replay="Mine">Mine<b>${mine}</b></button><button class="kf-tab" role="tab" aria-selected="false" data-kf-replay="Team">Team<b>${counts.team}</b></button></div><a class="kf-search" href="${base}?open=search">Search tasks</a><button class="kf-filter" data-kf-replay="Filter">${kinFirstIcon("filter")}Filter</button>${groups.join("")}${
      counts.doneRecently > 0
        ? `<p class="kf-section">Done in the last 14 days · ${counts.doneRecently}</p>`
        : ""
    }${
      first.ownerLevel
        ? ""
        : `<p class="kf-section">You see tasks you hold, tasks you asked for, and tasks on your projects.</p>`
    }`;
  };
  const read = () =>
    data.rpc
      .call("kin.first.tasks", { orgId: data.orgId })
      .then((value) => draw(value as FirstTasks), fail);
  void read().then(() => {
    let seen = false;
    // The first event is where the tasks stand now; any later one means they moved.
    data.rpc.stream("kin.work.subscribe", { orgId: data.orgId }, () => {
      if (seen) void read();
      seen = true;
    });
  });
}
