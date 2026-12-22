// @ts-nocheck -- ported from the prototype; its owner removes this line before the engine merges.
/* oxlint-disable */
// The mistakes in new/planted-new.md, as edits.
import type { Plant } from "./plants.ts";
export const NEW: Record<string, Plant[]> = {
  rental: [
    {
      id: "R1",
      edit: (d) => {
        d.figures.deposits_held =
          "sum(money.amount on day where how = 'deposit' and hire.stage in ('reserved', 'out')) - sum(money.amount on day where how = 'deposit back' and hire.stage in ('reserved', 'out'))";
      },
    },
    {
      id: "R2",
      edit: (d) => {
        d.kinds.hires.stages.lost = {};
        d.kinds.hires.moves.lose = { from: ["out"], to: "lost" };
      },
    },
    {
      id: "R3",
      edit: (d) => {
        d.kinds.money.rules.back_while_out = {
          say: "Give deposits back while it is out.",
          is: "how != 'deposit back' or hire.stage = 'out'",
        };
      },
    },
    {
      id: "R4",
      edit: (d) => {
        d.kinds.hires.unique.where = "stage = 'reserved'";
      },
    },
    {
      id: "R5",
      edit: (d) => {
        d.roles.yard.hires.show.push("owed");
      },
    },
    {
      id: "R6",
      edit: (d) => {
        delete d.kinds.money.same;
      },
    },
    {
      id: "R7",
      edit: (d) => {
        d.kinds.hires.values.price = "round(days * rate) + late_days";
      },
    },
    {
      id: "R8",
      live: true,
      edit: (d) => {
        const k = d.kinds.hires;
        delete k.stages.out;
        delete k.moves.hand_over;
        k.moves.take_in.from = ["reserved"];
        k.unique.where = "stage = 'reserved'";
        k.rules.deposit_first.is = "stage != 'returned' or held >= 0";
        d.kinds.machines.values.out_now = "count(hires where stage = 'reserved')";
        d.figures.out_now = "count(hires where stage = 'reserved')";
        d.roles.desk.hires.do = ["add", "edit", "take_in"];
        d.roles.yard.hires.see = "stage = 'reserved'";
        d.screens.home.open.where = "stage = 'reserved'";
      },
    },
    {
      id: "R9",
      edit: (d) => {
        d.kinds.hires.values.price = "round((days - 1) * rate) + round(late_days * rate)";
      },
    },
  ],
  coaching: [
    {
      id: "K1",
      edit: (d) => {
        d.figures.income =
          "sum(fees.amount on paid_on where how != 'refund' and programme.stage = 'active') - sum(fees.amount on paid_on where how = 'refund' and programme.stage = 'active')";
      },
    },
    {
      id: "K2",
      edit: (d) => {
        delete d.kinds.programmes.moves.resume;
        d.kinds.programmes.moves.end.from = ["active"];
        d.roles.coach.programmes.do = ["pause"];
      },
    },
    {
      id: "K3",
      edit: (d) => {
        const p = d.kinds.programmes;
        p.rules.all_back = {
          say: "Give the money back first.",
          is: "stage != 'ended' or paid = 0",
        };
        d.kinds.fees.fields.how.of = ["bank", "card"];
        p.values.paid = "sum(fees.amount)";
        d.figures.income = "sum(fees.amount on paid_on)";
      },
    },
    {
      id: "K4",
      edit: (d) => {
        d.kinds.fees.unique = d.kinds.fees.same;
        delete d.kinds.fees.same;
      },
    },
    {
      id: "K5",
      edit: (d) => {
        delete d.kinds.meetings.fields.at.need;
      },
    },
    {
      id: "K6",
      edit: (d) => {
        d.roles.assistant.programmes.show.push("note_count");
      },
    },
    {
      id: "K7",
      edit: (d) => {
        d.kinds.programmes.values.held = "count(meetings where stage in ('held', 'cancelled'))";
      },
    },
    {
      id: "K8",
      edit: (d) => {
        d.kinds.programmes.rules.enough.is = "left > 0";
      },
    },
    {
      id: "K9",
      live: true,
      edit: (d) => {
        const p = d.kinds.programmes;
        delete p.stages.paused;
        delete p.moves.pause;
        delete p.moves.resume;
        p.moves.end.from = ["active"];
        d.kinds.meetings.rules.running.is = "stage != 'planned' or programme.stage = 'active'";
        d.roles.coach.programmes.do = [];
      },
    },
  ],
};
