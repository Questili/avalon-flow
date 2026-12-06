import { button, tap, type } from "./support.ts";

export const editGoal = [tap(button("Section actions")), tap("menuitem=Change this")] as const;
export const saveGoal = [
  ...editGoal,
  type("textbox=Changing Goal", "Patients can reserve or reschedule a clinic visit online."),
  tap(button("Save")),
] as const;
export const exportPdf = [tap(button("Doc actions")), tap("menuitem=Export PDF")] as const;
export const fileBrief = [tap(button("Change"))] as const;
