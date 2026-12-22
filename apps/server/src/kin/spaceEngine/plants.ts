// plants.ts: mistakes an author could make, as edits to the correct definitions. `live` marks a new version of a running Space.
import * as NodeFS from "node:fs";
import type { Def } from "./lang.ts";

export const load = (file: string): Def =>
  JSON.parse(NodeFS.readFileSync(`${import.meta.dirname}/${file}`, "utf8"));

// oxlint-disable-next-line typescript/no-explicit-any -- an edit reaches into a definition by names only that definition has
type Loose = any;
export type Plant = { id: string; live?: true; edit: (d: Loose) => void };
const swap = (o: Loose, k: string, a: string, b: string) => {
  if (!o[k].includes(a)) throw new Error(`"${a}" is not in ${k}: ${o[k]}`);
  o[k] = o[k].replaceAll(a, b);
};
export const PLANTS: Record<string, Plant[]> = {
  tasks: [
    {
      id: "T1",
      edit: (d) => {
        d.kinds.tasks.stages.blocked = {};
        d.kinds.tasks.moves.block = { from: ["open", "doing"], to: "blocked" };
      },
    },
    {
      id: "T2",
      edit: (d) => {
        for (const m of ["start", "finish", "drop"])
          d.kinds.tasks.moves[m].from = d.kinds.tasks.moves[m].from.filter(
            (x: string) => x !== "waiting",
          );
      },
    },
    {
      id: "T3",
      edit: (d) => {
        d.kinds.projects.values.open_tasks = "count(tasks)";
      },
    },
    {
      id: "T4",
      edit: (d) => {
        d.roles.team.tasks.see = "owner = me";
        d.roles.team.projects.show = ["name", "lead", "people", "ends", "open_tasks", "stage"];
      },
    },
    {
      id: "T5",
      live: true,
      edit: (d) => {
        const k = d.kinds.tasks;
        delete k.stages.waiting;
        delete k.moves.wait;
        for (const m of Object.values(k.moves) as any[])
          m.from = m.from.filter((x: string) => x !== "waiting");
        d.roles.team.tasks.do = d.roles.team.tasks.do.filter((x: string) => x !== "wait");
      },
    },
    {
      id: "T6",
      edit: (d) => {
        d.kinds.tasks.values.late = "if(due < today, 'yes', 'no')";
      },
    },
    {
      id: "T7",
      edit: (d) => {
        d.kinds.tasks.moves.finish.asks = ["proof"];
      },
    },
  ],
  invoices: [
    {
      id: "I1",
      edit: (d) =>
        swap(
          d.figures,
          "received",
          "where how = 'cash'",
          "where how = 'cash' and invoice.stage = 'sent'",
        ),
    },
    {
      id: "I2",
      edit: (d) => {
        d.figures.received = "sum(payments.arrived on paid_on where how = 'cash')";
      },
    },
    {
      id: "I3",
      edit: (d) => {
        d.kinds.payments.rules.after_sending.is = "invoice.stage = 'sent'";
      },
    },
    {
      id: "I4",
      edit: (d) => {
        delete d.kinds.payments.same;
      },
    },
    {
      id: "I5",
      edit: (d) =>
        swap(
          d.kinds.invoices.values,
          "cash",
          "sum(payments.amount where how = 'cash')",
          "sum(payments.arrived where how = 'cash')",
        ),
    },
    {
      id: "I6",
      edit: (d) => {
        d.roles.designer.invoices.show.push("owed");
      },
    },
    {
      id: "I7",
      live: true,
      edit: (d) => {
        const p = d.kinds.payments,
          v = d.kinds.invoices.values;
        p.fields.how.of = ["cash", "tax withheld", "written off"];
        v.cash = "sum(payments.amount where how = 'cash')";
        p.rules.after_sending.is = "invoice.stage = 'sent'";
        p.rules.bank_amount.is = "if(how = 'cash', arrived > 0, blank(arrived))";
        d.figures.received = "sum(payments.arrived on paid_on where how = 'cash')";
      },
    },
    {
      id: "I8",
      edit: (d) => {
        d.kinds.payments.rules.on_time = {
          say: "This payment is late.",
          is: "paid_on <= invoice.due",
        };
      },
    },
    {
      id: "I9",
      edit: (d) => swap(d.kinds.invoices.values, "status", "due < today", "due <= today"),
    },
    {
      id: "I10",
      edit: (d) => {
        d.kinds.invoices.rules.not_overpaid.is = "stage != 'sent' or cash <= total";
      },
    },
  ],
  clinic: [
    {
      id: "C1",
      edit: (d) => {
        d.kinds.packages.done = "owed = 0 and booked = 0 and left = 0";
      },
    },
    {
      id: "C2",
      edit: (d) => {
        d.figures.taken = "sum(payments.amount on paid_on where how != 'refund')";
      },
    },
    {
      id: "C3",
      edit: (d) => {
        d.figures.taken =
          "sum(payments.amount on paid_on where how != 'refund' and package.expires >= today) - sum(payments.amount on paid_on where how = 'refund' and package.expires >= today)";
      },
    },
    {
      id: "C4",
      edit: (d) => {
        d.kinds.appointments.stages.arrived = {};
        d.kinds.appointments.moves.arrive = { from: ["booked"], to: "arrived" };
      },
    },
    {
      id: "C5",
      edit: (d) => {
        d.kinds.payments.unique = d.kinds.payments.same;
        delete d.kinds.payments.same;
      },
    },
    {
      id: "C6",
      edit: (d) => {
        d.roles.doctor.packages.show.push("paid");
      },
    },
    {
      id: "C7",
      edit: (d) => {
        const k = d.kinds.appointments;
        k.apart = {
          by: ["doctor"],
          from: "at",
          to: "at",
          where: "stage = 'booked'",
          say: "That doctor is busy then.",
        };
        delete k.unique;
      },
    },
    {
      id: "C8",
      edit: (d) => {
        d.kinds.packages.rules.enough_sessions.is = "left > 0";
      },
    },
    {
      id: "C9",
      live: true,
      edit: (d) => {
        const k = d.kinds.appointments;
        delete k.stages.missed;
        delete k.moves.no_show;
        k.moves.reopen.from = ["done", "cancelled"];
        d.kinds.packages.values.used = "count(appointments where stage = 'done')";
        delete d.figures.no_shows;
        d.screens.home.now.figures = d.screens.home.now.figures.filter(
          (x: string) => !x.startsWith("no_shows"),
        );
        for (const r of Object.values(d.roles) as any[])
          r.appointments.do = r.appointments.do.filter((x: string) => x !== "no_show");
      },
    },
  ],
  shop: [
    {
      id: "S1",
      edit: (d) =>
        swap(
          d.kinds.products.values,
          "on_hand",
          "purchase.stage = 'received'",
          "purchase.stage in ('ordered', 'received')",
        ),
    },
    {
      id: "S2",
      edit: (d) => {
        d.figures.takings = "sum(sales.total on sold_on where stage = 'sold')";
      },
    },
    {
      id: "S3",
      edit: (d) => {
        delete d.kinds.sales.moves.take_back.asks;
      },
    },
    {
      id: "S4",
      edit: (d) => {
        d.kinds.products.rules.in_stock.is = "on_hand > 0";
      },
    },
    {
      id: "S5",
      edit: (d) => {
        d.kinds.products.values.spent =
          "sum(purchase_lines.amount where purchase.stage = 'received')";
        d.roles.till.products.show.push("spent");
      },
    },
    {
      id: "S6",
      edit: (d) => {
        d.kinds.counts.unique = d.kinds.counts.same;
        delete d.kinds.counts.same;
      },
    },
    {
      id: "S7",
      edit: (d) => {
        d.kinds.sales.rules.has_items.is = "total > 0";
      },
    },
    {
      id: "S8",
      live: true,
      edit: (d) => {
        d.kinds.sales.stages.parked = {};
        d.kinds.sales.moves.park = { from: ["open"], to: "parked" };
        d.kinds.sales.done = "stage in ('sold', 'returned')";
      },
    },
  ],
  admissions: [
    {
      id: "A1",
      edit: (d) => {
        d.kinds.payments.rules = {
          while_open: {
            say: "This application isn't open.",
            is: "application.stage in ('offered', 'enrolled')",
          },
        };
      },
    },
    {
      id: "A2",
      edit: (d) => {
        d.figures.fees_in =
          "sum(payments.amount on paid_on where how != 'refund' and application.stage = 'enrolled') - sum(payments.amount on paid_on where how = 'refund' and application.stage = 'enrolled')";
      },
    },
    {
      id: "A3",
      edit: (d) => {
        d.kinds.applications.rules.fee_paid.is = "stage != 'enrolled' or paid > fee";
      },
    },
    {
      id: "A4",
      edit: (d) => {
        d.kinds.classes.values.taken = "count(applications where stage = 'enrolled')";
      },
    },
    {
      id: "A5",
      edit: (d) => {
        d.roles.teacher.applications.show.push("paid");
      },
    },
    {
      id: "A6",
      edit: (d) => {
        delete d.kinds.payments.same;
      },
    },
    {
      id: "A7",
      edit: (d) => {
        d.kinds.applications.moves.invite.asks = ["visit"];
      },
    },
    {
      id: "A8",
      live: true,
      edit: (d) => {
        const k = d.kinds.applications;
        delete k.stages.interview;
        delete k.moves.invite;
        k.moves.offer.from = ["submitted"];
        k.moves.decline.from = ["submitted"];
        k.moves.withdraw.from = k.moves.withdraw.from.filter((x: string) => x !== "interview");
        delete k.waits;
        d.figures.waiting = "count(applications where stage = 'submitted')";
        d.roles.office.applications.do = d.roles.office.applications.do.filter(
          (x: string) => x !== "invite",
        );
      },
    },
  ],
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
