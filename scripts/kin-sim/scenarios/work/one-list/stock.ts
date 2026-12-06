import {
  KIN_DEFAULT_HOME_CURRENCY,
  KinRecordDetail,
  KinWorkListResult,
  type KinListDefinition,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle, SimRule } from "../../../types.ts";
import { phoneOrg, rule } from "../read-states.ts";
import { object, rows } from "../shaped-answers.ts";

const decodeRecord = Schema.decodeUnknownSync(KinRecordDetail);
const decodeList = Schema.decodeUnknownSync(KinWorkListResult);
export const stockList = "pilot_stock";
export const stockKey = "ST-1";
export const stockOpen = { web: `list/${stockList}`, phone: `${phoneOrg}/lists/${stockList}` };
export const stockTitle = "Pilot clinic appointment slips";
export const stockField = {
  key: "onHand",
  label: "On hand",
  type: "number",
  sensitive: false,
} as const;
export const stockCheck = { field: stockField.key, below: 12 };
export const stockDef = {
  list: stockList,
  name: "Pilot stock",
  prefix: "ST",
  builtIn: false,
  states: ["open", "done", "dropped"],
  stateLabels: { open: "In use", done: "Counted", dropped: "Put away" },
  defaultState: "open",
  categories: ["paper", "signs"],
  fields: [
    stockField,
    { key: "reorder", label: "Reorder at", type: "number", sensitive: false },
    { key: "checked", label: "Count verified", type: "yesno", sensitive: false },
    { key: "room", label: "Old stock room", type: "text", sensitive: false, retired: true },
    { key: "printDay", label: "Print day", type: "date", sensitive: false },
    { key: "attachment", label: "Proof files", type: "file", sensitive: false },
  ],
  amount: true,
  currency: KIN_DEFAULT_HOME_CURRENCY,
  dateLabel: "Counted on",
  dueLabel: "Restock by",
  sensitive: false,
  archivedAt: null,
  rev: 1,
  open: 1,
} satisfies KinListDefinition;

export function stockFixture(
  def: KinListDefinition = stockDef,
  shape: (item: ReturnType<typeof object>) => unknown = (item) => item,
  extra: ReadonlyArray<SimRule> = [],
) {
  return async (sim: SimHandle) => {
    const access = object(await sim.rpc("owner", "kin.access.me", {}));
    const lists = object(await sim.rpc("owner", "kin.work.lists", {}));
    const live = object(await sim.rpc("owner", "kin.work.get", { key: "W-1" }));
    const shell = object(access.shell);
    const { party: _party, project: _project, comments: _comments, ...base } = live;
    const item = decodeRecord(
      shape({
        ...base,
        recordId: "rec_sim_work_pilot_slips",
        key: stockKey,
        list: stockList,
        title: stockTitle,
        owner: base.createdBy,
        dueAt: "2026-11-24T12:00:00.000Z",
        dueAllDay: true,
        late: true,
        listCategory: "paper",
        fields: {
          onHand: "8",
          reorder: "12",
          checked: "no",
          room: "Print room shelf",
          printDay: "2026-11-24",
        },
        changes: [],
      }),
    );
    await sim.setRules([
      rule("kin.access.me", {
        kind: "replace",
        value: {
          ...access,
          shell: {
            ...shell,
            sections: [...rows(shell.sections), { id: `list:${stockList}`, on: true }],
          },
        },
      }),
      rule("kin.work.lists", {
        kind: "replace",
        value: { ...lists, lists: [...rows(lists.lists), def] },
      }),
      rule(
        "kin.work.list",
        {
          kind: "replace",
          value: decodeList({
            records: [item],
            total: 1,
            nextCursor: null,
            seq: item.seq,
            asOf: item.updatedAt,
          }),
        },
        { list: stockList },
      ),
      rule("kin.work.get", { kind: "replace", value: item }, { key: stockKey }),
      ...extra,
    ]);
  };
}
